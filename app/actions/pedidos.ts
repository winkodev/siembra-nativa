'use server';

import { createClient, createServiceClient } from '@/lib/supabase/server';
import { getAppConfig } from '@/lib/supabase/config';
import { revalidatePath } from 'next/cache';
import { registrarAccion, registrarActividadSocio } from '@/lib/audit';
import { avisarAdmins } from '@/lib/email';
import { registrarCobroPedido, revertirCobroPedido } from '@/lib/tesoreria';
import { estaBloqueada } from '@/lib/utils';
import type {
  ActionResponse, CarritoItem, EstadoPedido,
} from '@/lib/types/database';

// Comprobante: tipos y tamaño aceptados (mismo criterio que el certificado)
const COMPROBANTE_TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const COMPROBANTE_MAX   = 10 * 1024 * 1024;

function validarComprobante(archivo: File | null): string | null {
  if (!archivo || archivo.size === 0) return 'Adjuntá el comprobante de pago para confirmar';
  if (!COMPROBANTE_TIPOS.includes(archivo.type)) return 'El comprobante tiene que ser JPG, PNG, WEBP o PDF';
  if (archivo.size > COMPROBANTE_MAX) return 'El comprobante no puede superar 10 MB';
  return null;
}

export async function crearPedido(
  items: CarritoItem[],
  notas: string,
  franjaId?: string | null,
  cuponId?: string | null,
  fechaEntrega?: string | null,  // YYYY-MM-DD
  fdComprobante?: FormData | null // campo "comprobante": obligatorio si la config lo exige
): Promise<ActionResponse<{ pedido_id: string }>> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };

  if (items.length === 0) return { ok: false, error: 'El pedido está vacío' };

  // Comprobante obligatorio: se valida en el SERVIDOR (la config se lee acá,
  // no en el navegador) y se sube ANTES de crear el pedido. Si la subida
  // falla, el pedido no se crea: nunca queda un pedido sin comprobante.
  // Día o franja bloqueados por el club (vacaciones, feriados): se valida antes de subir nada
  if (fechaEntrega && franjaId) {
    const { data: bloqueos } = await supabase.from('fechas_bloqueadas').select('fecha, franja_id').eq('fecha', fechaEntrega);
    if (estaBloqueada(bloqueos ?? [], fechaEntrega, franjaId)) {
      return { ok: false, error: 'Ese día u horario ya no está disponible. Elegí otro.' };
    }
  }

  const config = await getAppConfig();
  // Socio exceptuado por un admin: no se le exige comprobante
  const { data: perfil } = await supabase.from('profiles').select('sin_comprobante').eq('id', user.id).single();
  const obligatorio = config.comprobante_obligatorio && !perfil?.sin_comprobante;
  const archivo = (fdComprobante?.get('comprobante') as File | null) ?? null;
  let comprobantePath: string | null = null;
  if (obligatorio || (archivo && archivo.size > 0)) {
    const invalido = validarComprobante(archivo);
    if (invalido && obligatorio) return { ok: false, error: invalido };
    if (!invalido && archivo) {
      const ext  = archivo.name.split('.').pop() ?? 'jpg';
      const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
      const { error: upError } = await supabase.storage.from('comprobantes-pago').upload(path, archivo);
      if (upError) return { ok: false, error: 'No se pudo subir el comprobante. Probá con una foto más liviana o un PDF.' };
      comprobantePath = path;
    }
  }

  // Toda la validación (habilitación, límite, stock neto de reservas,
  // franja) y la creación ocurren en UNA función SQL con lock:
  // dos confirmaciones simultáneas ya no pueden reservar el mismo stock
  const payload = items.map(i =>
    i.tipo_item === 'genetica'
      ? { tipo: 'genetica', id: i.id, cantidad: i.cantidad_gramos }
      : { tipo: 'producto', id: i.id, cantidad: i.cantidad_unidades }
  );

  const { data, error } = await supabase.rpc('crear_pedido', {
    p_items: payload,
    p_notas: notas || null,
    p_franja_id: franjaId ?? null,
    // Cupón personal: la base lo valida (dueño, disponible, vencimiento, flores) y lo marca usado
    p_cupon_id: cuponId ?? null,
    p_fecha_entrega: fechaEntrega ?? null,
  });

  if (error || !data) {
    // El pedido no se creó: el comprobante ya subido se borra para no dejar basura
    if (comprobantePath) await supabase.storage.from('comprobantes-pago').remove([comprobantePath]);
    // Los RAISE EXCEPTION de la función llegan con el mensaje ya legible
    return { ok: false, error: error?.message ?? 'Error al crear el pedido' };
  }

  // Asociar el comprobante al pedido (el socio no tiene UPDATE sobre pedidos: service client)
  if (comprobantePath) {
    await createServiceClient()
      .from('pedidos')
      .update({ comprobante_path: comprobantePath, comprobante_subido_at: new Date().toISOString() })
      .eq('id', data.pedido_id);
  }

  await registrarActividadSocio(user.id, 'crear_pedido', { numero: data.numero, items: items.length, cupon: Boolean(cuponId), comprobante: Boolean(comprobantePath) });

  // Aviso por email a los admins (si está activado en Configuración → Avisos)
  const { data: socioPedido } = await supabase.from('profiles').select('nombre').eq('id', user.id).single();
  const gramosPedido = items.reduce((a, i) => a + (i.tipo_item === 'genetica' ? i.cantidad_gramos : 0), 0);
  await avisarAdmins('nuevo_pedido', `Pedido nuevo #${String(data.numero).padStart(4, '0')}`, [
    `Socio: ${socioPedido?.nombre ?? '—'}`,
    `Flores: ${gramosPedido} g · ${items.length} ítem${items.length === 1 ? '' : 's'}`,
    cuponId ? 'Con cupón aplicado' : '',
  ].filter(Boolean), { label: 'Ver pedidos', href: '/admin/pedidos' });

  revalidatePath('/socio/pedidos');
  // El pedido pendiente reserva stock: la tienda debe reflejarlo
  revalidatePath('/socio/tienda');
  return { ok: true, data: { pedido_id: data.pedido_id } };
}

// Controles previos a la aprobación: armado del pedido y chequeo del
// comprobante. Cada marca registra quién la hizo y cuándo.
export type TipoCheck = 'armado' | 'comprobante';

export async function marcarCheckPedido(
  pedidoId: string,
  tipo: TipoCheck,
  marcar: boolean
): Promise<ActionResponse<{ por: string | null; at: string | null; nombre: string | null; estado: EstadoPedido }>> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };

  const { data: perfil } = await supabase
    .from('profiles')
    .select('rol, nombre')
    .eq('id', user.id)
    .single();
  if (perfil?.rol !== 'admin') return { ok: false, error: 'No autorizado' };

  const at = marcar ? new Date().toISOString() : null;
  const por = marcar ? user.id : null;
  const patch = tipo === 'armado'
    ? { armado_por: por, armado_at: at }
    : { comprobante_ok_por: por, comprobante_ok_at: at };

  const { data: actualizado, error } = await supabase.from('pedidos').update(patch).eq('id', pedidoId)
    .select('estado, armado_at, comprobante_ok_at').single();
  if (error || !actualizado) return { ok: false, error: 'Error al registrar el control' };

  await registrarAccion(
    supabase,
    marcar ? `check_${tipo}` : `descheck_${tipo}`,
    'pedidos',
    { pedido_id: pedidoId }
  );

  // Con los dos controles marcados el pedido pasa solo a Listo (sin clic extra)
  let estado: EstadoPedido = actualizado.estado;
  if (marcar && actualizado.estado === 'pendiente' && actualizado.armado_at && actualizado.comprobante_ok_at) {
    const res = await cambiarEstadoPedido(pedidoId, 'aprobado');
    if (res.ok) estado = 'aprobado';
    else return { ok: false, error: `Control marcado, pero no pasó a Listo: ${res.error}` };
  }

  revalidatePath('/admin/pedidos');
  return { ok: true, data: { por, at, nombre: marcar ? (perfil?.nombre ?? null) : null, estado } };
}

// Desde qué estados se puede pasar a cada estado destino
const transicionesValidas: Record<'aprobado' | 'entregado' | 'cancelado', EstadoPedido[]> = {
  aprobado:  ['pendiente'],
  entregado: ['aprobado'],
  cancelado: ['pendiente', 'aprobado'],
};

export async function cambiarEstadoPedido(
  pedidoId: string,
  nuevoEstado: 'aprobado' | 'entregado' | 'cancelado'
): Promise<ActionResponse> {
  const supabase = createClient();

  const { data: pedido } = await supabase
    .from('pedidos')
    .select('estado, comprobante_path, socio_id, numero, entrega_franja, armado_at, comprobante_ok_at, manual')
    .eq('id', pedidoId)
    .single();

  if (!pedido) return { ok: false, error: 'Pedido no encontrado' };

  // Trazabilidad: no se aprueba sin los dos controles marcados
  if (nuevoEstado === 'aprobado' && (!pedido.armado_at || !pedido.comprobante_ok_at)) {
    return { ok: false, error: 'Marcá los controles de armado y comprobante antes de aprobar.' };
  }

  // Guard de transiciones: evita doble aprobación (descuento doble de stock)
  // y saltos inválidos como pendiente → entregado
  if (!transicionesValidas[nuevoEstado].includes(pedido.estado)) {
    return { ok: false, error: `El pedido ya no está en un estado que permita marcarlo como ${nuevoEstado}.` };
  }

  // Si el comprobante es obligatorio, no se puede aprobar sin él
  if (nuevoEstado === 'aprobado') {
    const config = await getAppConfig();
    // Los pedidos manuales se cobran en mano: alcanza con el check "Comprobante chequeado"
    // Los socios exceptuados tampoco necesitan comprobante
    const { data: socio } = config.comprobante_obligatorio && !pedido.comprobante_path && !pedido.manual
      ? await supabase.from('profiles').select('sin_comprobante').eq('id', pedido.socio_id).single()
      : { data: null };
    if (config.comprobante_obligatorio && !pedido.comprobante_path && !pedido.manual && !socio?.sin_comprobante) {
      return { ok: false, error: 'No se puede aprobar: el socio todavía no cargó el comprobante de pago.' };
    }
  }

  // Al entregar se registra el momento real de la dispensa (para estadísticas)
  const cambios: { estado: EstadoPedido; fecha_entregado?: string } = { estado: nuevoEstado };
  if (nuevoEstado === 'entregado') cambios.fecha_entregado = new Date().toISOString();

  // Lock optimista: solo actualiza si el estado no cambió desde la lectura
  // (dos pestañas aprobando a la vez → solo una gana)
  const { data: actualizado } = await supabase
    .from('pedidos')
    .update(cambios)
    .eq('id', pedidoId)
    .eq('estado', pedido.estado)
    .select('id')
    .single();

  if (!actualizado) {
    return { ok: false, error: 'El pedido fue modificado desde otra sesión. Recargá la página.' };
  }

  if (nuevoEstado === 'aprobado') {
    // Descuento real de stock (FIFO flores + unidades productos)
    const { error: stockError } = await supabase.rpc('descontar_stock_pedido', {
      p_pedido_id: pedidoId,
    });
    if (stockError) {
      // Revertir la aprobación si no hay stock físico suficiente
      await supabase.from('pedidos').update({ estado: 'pendiente' }).eq('id', pedidoId);
      return { ok: false, error: 'Error al descontar stock: ' + stockError.message };
    }
    // Tesorería: el cobro entra a la cuenta configurada (si hay)
    const { data: { user: aprobador } } = await supabase.auth.getUser();
    await registrarCobroPedido(pedidoId, aprobador?.id ?? '');
  }

  // Cancelar libera el cupón que se haya usado en el pedido (vuelve a disponible)
  // y saca el cobro de tesorería si había entrado
  if (nuevoEstado === 'cancelado') {
    await supabase.rpc('liberar_cupon_pedido', { p_pedido_id: pedidoId });
    await revertirCobroPedido(pedidoId);
  }

  if (nuevoEstado === 'cancelado' && pedido.estado === 'aprobado') {
    // El pedido ya había descontado stock: devolverlo
    const { error: restError } = await supabase.rpc('restaurar_stock_pedido', {
      p_pedido_id: pedidoId,
    });
    if (restError) {
      return { ok: false, error: 'Pedido cancelado, pero falló la devolución de stock: ' + restError.message };
    }
  }

  // Notificación in-app para el socio (confirmado / entregado)
  if (nuevoEstado === 'aprobado' || nuevoEstado === 'entregado') {
    const numeroTxt = pedido.numero != null ? `#${String(pedido.numero).padStart(4, '0')}` : '';
    await supabase.from('notificaciones').insert(
      nuevoEstado === 'aprobado'
        ? {
            socio_id: pedido.socio_id,
            titulo: `Tu pedido ${numeroTxt} fue confirmado`,
            mensaje: pedido.entrega_franja
              ? `El club confirmó tu pedido. Entrega: ${pedido.entrega_franja}.`
              : 'El club confirmó tu pedido y lo está preparando.',
          }
        : {
            socio_id: pedido.socio_id,
            titulo: `Tu pedido ${numeroTxt} fue entregado`,
            mensaje: '¡Gracias! Cualquier consulta, escribile al club.',
          }
    );
    revalidatePath('/socio/dashboard');
  }

  await registrarAccion(supabase, `pedido_${nuevoEstado}`, 'pedidos', { pedido_id: pedidoId }, pedido.socio_id);
  revalidatePath('/admin/pedidos');
  revalidatePath('/socio/pedidos');
  // Aprobar/cancelar cambia la disponibilidad visible en tienda
  revalidatePath('/socio/tienda');
  return { ok: true, data: undefined };
}

// ------------------------------------------------------------
// Comprobante de pago
// ------------------------------------------------------------

export async function subirComprobante(
  fd: FormData
): Promise<ActionResponse<{ comprobante_path: string; comprobante_subido_at: string }>> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };

  const pedidoId = fd.get('pedido_id') as string;
  const archivo  = fd.get('comprobante') as File | null;
  if (!archivo || archivo.size === 0) return { ok: false, error: 'Seleccioná un archivo' };

  // El pedido debe ser propio (RLS solo muestra los del socio) y estar activo
  const { data: pedido } = await supabase
    .from('pedidos')
    .select('id, socio_id, estado')
    .eq('id', pedidoId)
    .single();

  if (!pedido || pedido.socio_id !== user.id) {
    return { ok: false, error: 'Pedido no encontrado' };
  }
  if (pedido.estado === 'entregado' || pedido.estado === 'cancelado') {
    return { ok: false, error: 'Este pedido ya no admite comprobante' };
  }

  // Path: {user_id}/{pedido_id}.{ext} — upsert permite reemplazarlo
  const ext  = archivo.name.split('.').pop();
  const path = `${user.id}/${pedidoId}.${ext}`;
  const { error: upError } = await supabase.storage
    .from('comprobantes-pago')
    .upload(path, archivo, { upsert: true });

  if (upError) return { ok: false, error: 'Error al subir el comprobante' };

  // El socio no tiene UPDATE sobre pedidos (RLS): con la propiedad ya
  // verificada, el registro del path se hace con el service client
  const subidoAt = new Date().toISOString();
  const admin = createServiceClient();
  const { error: updError } = await admin
    .from('pedidos')
    .update({ comprobante_path: path, comprobante_subido_at: subidoAt })
    .eq('id', pedidoId);
  if (!updError) {
    await registrarActividadSocio(user.id, 'subir_comprobante', { pedido_id: pedidoId });
    const { data: socioComp } = await supabase.from('profiles').select('nombre').eq('id', user.id).single();
    await avisarAdmins('comprobante', 'Comprobante de pago subido', [
      `Socio: ${socioComp?.nombre ?? '—'}`,
      'Revisalo y marcá el control en el pedido.',
    ], { label: 'Ver pedidos', href: '/admin/pedidos' });
  }

  if (updError) return { ok: false, error: 'Error al registrar el comprobante' };

  revalidatePath('/socio/pedidos');
  revalidatePath('/admin/pedidos');
  return { ok: true, data: { comprobante_path: path, comprobante_subido_at: subidoAt } };
}

export async function verComprobante(pedidoId: string): Promise<ActionResponse<{ url: string }>> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };

  const { data: p } = await supabase.from('profiles').select('rol').eq('id', user.id).single();
  if (p?.rol !== 'admin') return { ok: false, error: 'No autorizado' };

  const { data: pedido } = await supabase
    .from('pedidos')
    .select('comprobante_path, socio_id')
    .eq('id', pedidoId)
    .single();

  if (!pedido?.comprobante_path) return { ok: false, error: 'El pedido no tiene comprobante cargado' };

  // Registrar acceso a documento financiero (mismo criterio que certificados)
  await supabase.from('audit_log').insert({
    admin_id: user.id,
    accion: 'ver_comprobante_pago',
    recurso: 'comprobante_pago',
    socio_afectado_id: pedido.socio_id,
    metadata: { pedido_id: pedidoId },
  });

  // URL firmada válida por 5 minutos
  const { data: signed } = await supabase.storage
    .from('comprobantes-pago')
    .createSignedUrl(pedido.comprobante_path, 300);

  if (!signed?.signedUrl) return { ok: false, error: 'No se pudo generar el acceso al comprobante' };
  return { ok: true, data: { url: signed.signedUrl } };
}

// ------------------------------------------------------------
// Superadmin: revertir un cambio de estado hecho por error.
//   entregado → aprobado : solo limpia la fecha de entrega (el stock no cambia)
//   aprobado  → pendiente: devuelve el stock descontado (igual que cancelar);
//                          los controles quedan marcados, se puede re-aprobar
//   cancelado → pendiente: reabre el pedido; vuelve a reservar stock virtual.
//                          El cupón que se liberó al cancelar NO se vuelve a aplicar.
// ------------------------------------------------------------
const reversiones: Record<string, EstadoPedido> = {
  entregado: 'aprobado',
  aprobado:  'pendiente',
  cancelado: 'pendiente',
};

export async function revertirEstadoPedido(pedidoId: string): Promise<ActionResponse<{ estado: EstadoPedido }>> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };
  const { data: yo } = await supabase.from('profiles').select('rol, superadmin').eq('id', user.id).single();
  if (yo?.rol !== 'admin' || !yo.superadmin) return { ok: false, error: 'Solo el superadmin puede revertir estados' };

  const { data: pedido } = await supabase
    .from('pedidos').select('estado, socio_id').eq('id', pedidoId).single();
  if (!pedido) return { ok: false, error: 'Pedido no encontrado' };

  const destino = reversiones[pedido.estado];
  if (!destino) return { ok: false, error: 'Este pedido no tiene nada que revertir' };

  // Devolver stock si el pedido había descontado (solo aprobado → pendiente)
  // y sacar el cobro de tesorería
  if (pedido.estado === 'aprobado') {
    const { error: restError } = await supabase.rpc('restaurar_stock_pedido', { p_pedido_id: pedidoId });
    if (restError) return { ok: false, error: 'No se pudo devolver el stock: ' + restError.message };
    await revertirCobroPedido(pedidoId);
  }

  const cambios: { estado: EstadoPedido; fecha_entregado?: null } = { estado: destino };
  if (pedido.estado === 'entregado') cambios.fecha_entregado = null;

  // Lock optimista: solo si el estado no cambió desde la lectura
  const { data: actualizado } = await supabase
    .from('pedidos').update(cambios).eq('id', pedidoId).eq('estado', pedido.estado).select('id').single();
  if (!actualizado) return { ok: false, error: 'El pedido cambió desde otra sesión. Recargá la página.' };

  await registrarAccion(supabase, 'pedido_revertido', 'pedidos', { pedido_id: pedidoId, de: pedido.estado, a: destino }, pedido.socio_id);
  revalidatePath('/admin/pedidos');
  revalidatePath('/socio/pedidos');
  revalidatePath('/socio/tienda');
  return { ok: true, data: { estado: destino } };
}

// ------------------------------------------------------------
// Pedido manual: lo carga un admin para alguien sin cuenta. Entra como
// pendiente y sigue el flujo normal (armado, comprobante, aprobar, entregar).
// El total es el que indica el admin (puede ser promocional); sin envío ni descuento.
// ------------------------------------------------------------
export async function crearPedidoManual(input: {
  items: { id: string; cantidad: number }[];
  total: number;
  cliente_nombre?: string;
  cliente_direccion?: string;
  notas?: string;
}): Promise<ActionResponse<{ pedido_id: string; numero: number }>> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };
  const { data: p } = await supabase.from('profiles').select('rol').eq('id', user.id).single();
  if (p?.rol !== 'admin') return { ok: false, error: 'No autorizado' };

  const items = input.items.filter(i => i.cantidad > 0);
  if (items.length === 0) return { ok: false, error: 'Agregá al menos una genética con gramos' };
  if (!(input.total >= 0)) return { ok: false, error: 'Indicá el total del pedido' };

  const { data, error } = await supabase.rpc('crear_pedido_manual', {
    p_items: items,
    p_total: input.total,
    p_cliente_nombre: input.cliente_nombre?.trim() || null,
    p_cliente_direccion: input.cliente_direccion?.trim() || null,
    p_notas: input.notas?.trim() || null,
  });
  if (error || !data) return { ok: false, error: error?.message ?? 'Error al crear el pedido' };

  await registrarAccion(supabase, 'pedido_manual', 'pedidos', { pedido_id: data.pedido_id, numero: data.numero, cliente: input.cliente_nombre?.trim() || null, total: input.total });
  revalidatePath('/admin/pedidos');
  revalidatePath('/socio/tienda');
  return { ok: true, data: { pedido_id: data.pedido_id, numero: data.numero } };
}

// ------------------------------------------------------------
// Reprogramar la entrega (admin): nueva franja + fecha, avisa al socio
// ------------------------------------------------------------
const DIAS_NOMBRE = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

export async function reprogramarPedido(pedidoId: string, franjaId: string, fecha: string): Promise<ActionResponse<{ entrega_franja: string; entrega_fecha: string }>> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };
  const { data: p } = await supabase.from('profiles').select('rol').eq('id', user.id).single();
  if (p?.rol !== 'admin') return { ok: false, error: 'No autorizado' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, error: 'Fecha inválida' };

  const { data: franja } = await supabase.from('franjas_horarias').select('*').eq('id', franjaId).single();
  if (!franja) return { ok: false, error: 'Franja no encontrada' };
  const d = new Date(`${fecha}T12:00:00`);
  if (!(franja.dias_semana ?? []).includes(d.getDay())) return { ok: false, error: 'Ese día no corresponde a la franja elegida' };

  const { data: pedido } = await supabase.from('pedidos').select('numero, estado, socio_id, manual, entrega_franja').eq('id', pedidoId).single();
  if (!pedido) return { ok: false, error: 'Pedido no encontrado' };
  if (pedido.estado === 'entregado' || pedido.estado === 'cancelado') return { ok: false, error: 'Este pedido ya no se puede reprogramar' };

  // Mismo formato que arma la base al confirmar: "Sábado 11/10 · 09:00–14:00 hs"
  const label = `${DIAS_NOMBRE[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} · ${franja.hora_desde.slice(0, 5)}–${franja.hora_hasta.slice(0, 5)} hs`;

  const { error } = await createServiceClient().from('pedidos').update({ entrega_franja: label, entrega_fecha: fecha }).eq('id', pedidoId);
  if (error) return { ok: false, error: 'Error al reprogramar' };

  // Aviso al socio (los pedidos manuales no tienen cuenta)
  if (!pedido.manual) {
    await supabase.from('notificaciones').insert({
      socio_id: pedido.socio_id,
      titulo: `Tu pedido #${String(pedido.numero).padStart(4, '0')} fue reprogramado`,
      mensaje: `Nueva entrega: ${label}.${pedido.entrega_franja ? ` Antes era ${pedido.entrega_franja}.` : ''}`,
    });
  }

  await registrarAccion(supabase, 'pedido_reprogramado', 'pedidos', { pedido_id: pedidoId, de: pedido.entrega_franja, a: label }, pedido.socio_id);
  revalidatePath('/admin/pedidos');
  revalidatePath('/socio/pedidos');
  revalidatePath('/socio/dashboard');
  return { ok: true, data: { entrega_franja: label, entrega_fecha: fecha } };
}

// ------------------------------------------------------------
// Mensaje del club al socio sobre un pedido (responde a sus notas, o lo que haga falta)
// ------------------------------------------------------------
export async function enviarMensajePedido(pedidoId: string, texto: string): Promise<ActionResponse> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'No autenticado' };
  const { data: p } = await supabase.from('profiles').select('rol').eq('id', user.id).single();
  if (p?.rol !== 'admin') return { ok: false, error: 'No autorizado' };

  const msg = texto.trim();
  if (!msg) return { ok: false, error: 'Escribí el mensaje' };
  if (msg.length > 1000) return { ok: false, error: 'El mensaje es demasiado largo (máx. 1000 caracteres)' };

  const { data: pedido } = await supabase.from('pedidos').select('numero, socio_id, manual').eq('id', pedidoId).single();
  if (!pedido) return { ok: false, error: 'Pedido no encontrado' };
  if (pedido.manual) return { ok: false, error: 'Los pedidos manuales no tienen una cuenta a la que escribir' };

  const { error } = await supabase.from('notificaciones').insert({
    socio_id: pedido.socio_id,
    titulo: `Mensaje del club sobre tu pedido #${String(pedido.numero).padStart(4, '0')}`,
    mensaje: msg,
  });
  if (error) return { ok: false, error: 'Error al enviar el mensaje' };

  await registrarAccion(supabase, 'mensaje_pedido', 'pedidos', { pedido_id: pedidoId, mensaje: msg.slice(0, 120) }, pedido.socio_id);
  revalidatePath('/socio/dashboard');
  return { ok: true, data: undefined };
}
