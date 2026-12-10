'use server';

import { createClient, createServiceClient } from '@/lib/supabase/server';
import { partidoDe } from '@/lib/georef';
import { buscarCodigoPostal } from '@/app/actions/geo';
import { revalidatePath } from 'next/cache';
import { registrarAccion } from '@/lib/audit';
import { extraerVencimientoReprocann } from '@/lib/reprocann/extraerVencimiento';
import type { ActionResponse, FichaSocio, Profile, SocioNota, TipoNotaSocio } from '@/lib/types/database';

// Verifica que el usuario sea admin y devuelve su ID
async function verificarAdmin(): Promise<string | null> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from('profiles')
    .select('rol')
    .eq('id', user.id)
    .single();

  return data?.rol === 'admin' ? user.id : null;
}

export async function toggleEstadoSocio(socioId: string, estado: 'activo' | 'inactivo'): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const service = createServiceClient();

  // La cuenta principal del club (superadmin) no se puede desactivar
  if (estado === 'inactivo') {
    const { data: target } = await service.from('profiles').select('superadmin').eq('id', socioId).single();
    if (target?.superadmin) {
      return { ok: false, error: 'La cuenta principal del club no se puede desactivar' };
    }
  }

  const patch = estado === 'inactivo'
    ? { estado, compra_habilitada: false }
    : { estado };

  const { error } = await service.from('profiles').update(patch).eq('id', socioId);
  if (error) return { ok: false, error: `Error al actualizar estado: ${error.message}` };

  await registrarAccion(createClient(), estado === 'activo' ? 'activar_socio' : 'desactivar_socio', 'socios', undefined, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}

// Aprobar REPROCANN habilita la tienda automáticamente
export async function aprobarReprocann(socioId: string): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const service = createServiceClient();

  // El vencimiento lo carga el admin al revisar el certificado: sin fecha no se aprueba
  const { data: actual } = await service
    .from('profiles')
    .select('reprocann_vencimiento')
    .eq('id', socioId)
    .single();
  if (!actual?.reprocann_vencimiento) {
    return { ok: false, error: 'Cargá la fecha de vencimiento del certificado antes de aprobar' };
  }

  const { error } = await service
    .from('profiles')
    .update({ reprocann_estado: 'aprobado', compra_habilitada: true })
    .eq('id', socioId);

  if (error) return { ok: false, error: `Error al aprobar: ${error.message}` };

  await registrarAccion(createClient(), 'aprobar_reprocann', 'reprocann', undefined, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}

// Revocar REPROCANN deshabilita la tienda automáticamente
export async function rechazarReprocann(socioId: string): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const service = createServiceClient();
  const { error } = await service
    .from('profiles')
    .update({ reprocann_estado: 'rechazado', compra_habilitada: false })
    .eq('id', socioId);

  if (error) return { ok: false, error: `Error al revocar: ${error.message}` };

  await registrarAccion(createClient(), 'rechazar_reprocann', 'reprocann', undefined, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}

// Corrige la fecha de vencimiento del REPROCANN. Si la fecha nueva es
// futura y el estado era "vencido", se re-aprueba (certificado renovado).
export async function actualizarVencimientoReprocann(
  socioId: string,
  fecha: string  // YYYY-MM-DD
): Promise<ActionResponse<{ reaprobado: boolean }>> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false, error: 'Fecha inválida' };

  const service = createServiceClient();
  const { data: actual } = await service
    .from('profiles')
    .select('reprocann_estado')
    .eq('id', socioId)
    .single();

  if (!actual) return { ok: false, error: 'Socio no encontrado' };

  const esFutura   = fecha >= new Date().toISOString().slice(0, 10);
  const reaprobado = actual.reprocann_estado === 'vencido' && esFutura;

  const patch: Record<string, unknown> = { reprocann_vencimiento: fecha };
  if (reaprobado) {
    patch.reprocann_estado = 'aprobado';
    patch.compra_habilitada = true;
  }

  const { error } = await service.from('profiles').update(patch).eq('id', socioId);
  if (error) return { ok: false, error: 'Error al actualizar el vencimiento' };

  await registrarAccion(createClient(), 'editar_vencimiento_reprocann', 'reprocann', { fecha }, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: { reaprobado } };
}

// ------------------------------------------------------------
// Ficha de actividad + log de notas del socio
// ------------------------------------------------------------

export async function obtenerFichaSocio(socioId: string): Promise<ActionResponse<FichaSocio>> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const supabase = createClient();
  const [{ data: pedidos }, { data: items }, { data: notas }] = await Promise.all([
    supabase
      .from('pedidos')
      .select('id, estado, created_at')
      .eq('socio_id', socioId)
      .order('created_at', { ascending: false }),
    // Items de los pedidos ENTREGADOS del socio (lo efectivamente retirado)
    supabase
      .from('pedido_items')
      .select('cantidad_gramos, cantidad_unidades, pedidos!inner(socio_id, estado)')
      .eq('pedidos.socio_id', socioId)
      .eq('pedidos.estado', 'entregado'),
    supabase
      .from('socio_notas')
      .select('*')
      .eq('socio_id', socioId)
      .order('created_at', { ascending: false }),
  ]);

  const listaItems = (items ?? []) as { cantidad_gramos: number | null; cantidad_unidades: number | null }[];
  const gramos     = listaItems.reduce((s, i) => s + (i.cantidad_gramos ?? 0), 0);
  const unidades   = listaItems.reduce((s, i) => s + (i.cantidad_unidades ?? 0), 0);
  const entregados = (pedidos ?? []).filter(p => p.estado === 'entregado').length;

  return {
    ok: true,
    data: {
      pedidos_total:      pedidos?.length ?? 0,
      pedidos_entregados: entregados,
      gramos_retirados:   gramos,
      unidades_retiradas: unidades,
      promedio_gramos:    entregados > 0 ? gramos / entregados : 0,
      ultimo_pedido:      pedidos?.[0]?.created_at ?? null,
      notas:              (notas ?? []) as SocioNota[],
    },
  };
}

export async function agregarNotaSocio(
  socioId: string,
  tipo: TipoNotaSocio,
  contenido: string
): Promise<ActionResponse<SocioNota>> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };
  if (!contenido.trim()) return { ok: false, error: 'La nota está vacía' };

  const supabase = createClient();
  const { data, error } = await supabase
    .from('socio_notas')
    .insert({ socio_id: socioId, admin_id: adminId, tipo, contenido: contenido.trim() })
    .select()
    .single();

  if (error || !data) return { ok: false, error: 'Error al guardar la nota' };

  await registrarAccion(supabase, 'agregar_nota', 'socio_notas', { tipo }, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data };
}

export async function eliminarNotaSocio(notaId: string): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const supabase = createClient();
  const { error } = await supabase.from('socio_notas').delete().eq('id', notaId);
  if (error) return { ok: false, error: 'Error al eliminar la nota' };

  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}

// Genera URL firmada de 5 minutos para ver el certificado REPROCANN
export async function obtenerCertificadoUrl(socioId: string, path: string): Promise<ActionResponse<{ url: string }>> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const service = createServiceClient();

  // Registrar en audit_log (Ley 25.326)
  await service.from('audit_log').insert({
    admin_id: adminId,
    accion: 'ver_certificado',
    recurso: 'reprocann_certificado',
    socio_afectado_id: socioId,
    metadata: { path },
  });

  const { data, error } = await service.storage
    .from('certificados-reprocann')
    .createSignedUrl(path, 300);

  if (error || !data) return { ok: false, error: 'No se pudo generar el acceso al certificado' };
  return { ok: true, data: { url: data.signedUrl } };
}

// Admin: lee la fecha de vencimiento del certificado guardado en el bucket
// (con IA) y la devuelve como SUGERENCIA. El admin la revisa y la guarda a mano.
export async function leerVencimientoCertificado(socioId: string): Promise<ActionResponse<{ vencimiento: string | null }>> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const service = createServiceClient();
  const { data: perfil } = await service
    .from('profiles')
    .select('reprocann_certificado_path')
    .eq('id', socioId)
    .single();

  const path = perfil?.reprocann_certificado_path;
  if (!path) return { ok: false, error: 'El socio no tiene certificado cargado' };

  const { data: archivo, error } = await service.storage
    .from('certificados-reprocann')
    .download(path);
  if (error || !archivo) return { ok: false, error: 'No se pudo descargar el certificado' };

  // El bucket puede no informar el mime: se infiere por extensión
  const ext  = path.split('.').pop()?.toLowerCase() ?? '';
  const mime = ext === 'pdf' ? 'application/pdf'
    : ext === 'png' ? 'image/png'
    : ext === 'webp' ? 'image/webp'
    : 'image/jpeg';

  const res = await extraerVencimientoReprocann(await archivo.arrayBuffer(), mime);
  if (!res.ok) return { ok: false, error: res.error };

  // Acceso a documento sensible: queda auditado igual que "ver certificado"
  await registrarAccion(createClient(), 'ver_certificado', 'reprocann_certificado', { path, motivo: 'leer_vencimiento' }, socioId);
  return { ok: true, data: { vencimiento: res.vencimiento } };
}

// Admin: deja validada la dirección del socio con la opción elegida en Georef.
// Calcula código postal y partido (zona). Piso e indicaciones no se tocan.
export type DireccionValidada = { direccion: string; localidad: string; provincia: string; normalizada: string; lat: number; lon: number; codigoPostal?: string | null };
export async function validarDireccionSocio(socioId: string, d: DireccionValidada): Promise<ActionResponse<Partial<Profile>>> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };
  if (!d.direccion.trim() || !isFinite(d.lat) || !isFinite(d.lon)) return { ok: false, error: 'Dirección inválida' };

  const ubic = await partidoDe(d.lat, d.lon);
  const postal = d.codigoPostal ?? ubic?.codigoPostal ?? await buscarCodigoPostal(d.lat, d.lon);
  const datos: Partial<Profile> = {
    direccion: d.direccion.trim(), localidad: d.localidad || null, provincia: d.provincia || null,
    direccion_normalizada: d.normalizada, latitud: d.lat, longitud: d.lon,
    direccion_validada_at: new Date().toISOString(), partido: ubic?.partido ?? null,
    ...(postal ? { codigo_postal: postal } : {}),
  };
  const { data, error } = await createServiceClient().from('profiles').update(datos).eq('id', socioId).select('*').single();
  if (error || !data) return { ok: false, error: 'Error al guardar la dirección' };

  await registrarAccion(createClient(), 'validar_direccion_socio', 'socios', { direccion: d.normalizada }, socioId);
  revalidatePath('/admin/socios');
  // Devuelve el perfil actualizado (incluida la tienda, que recalcula la base)
  return { ok: true, data: data as Profile };
}

// Coordenadas de lo que pega el admin: "-34.6, -58.4" o un link de Google Maps (también los cortos)
async function coordenadasDe(texto: string): Promise<{ lat: number; lon: number } | null> {
  let t = texto.trim();
  // Link corto (maps.app.goo.gl): se sigue la redirección para ver el link completo
  if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl)\//.test(t)) {
    try { t = (await fetch(t, { redirect: 'follow', signal: AbortSignal.timeout(6000) })).url; } catch { return null; }
  }
  try { t = decodeURIComponent(t); } catch { /* texto con % suelto: se usa tal cual */ }
  const patrones = [/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/, /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/, /^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/];
  for (const p of patrones) {
    const m = t.match(p);
    if (m) return { lat: parseFloat(m[1]), lon: parseFloat(m[2]) };
  }
  return null;
}

// Admin: valida la dirección con un punto marcado a mano (Google Maps), para calles que Georef no conoce.
// La dirección escrita por el socio queda igual; se agregan coordenadas, partido, provincia y CP.
export async function validarDireccionPorPunto(socioId: string, texto: string): Promise<ActionResponse<Partial<Profile>>> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };
  const punto = await coordenadasDe(texto);
  if (!punto) return { ok: false, error: 'No reconozco esas coordenadas. Pegá algo como -34.60, -58.38 o el link de Google Maps' };
  const ubic = await partidoDe(punto.lat, punto.lon);
  if (!ubic) return { ok: false, error: 'No pude ubicar ese punto en Argentina. Revisá las coordenadas o probá de nuevo en un minuto' };

  const service = createServiceClient();
  const { data: actual } = await service.from('profiles').select('direccion').eq('id', socioId).single();
  if (!actual?.direccion?.trim()) return { ok: false, error: 'El socio no tiene calle y número cargados' };
  const postal = ubic.codigoPostal ?? await buscarCodigoPostal(punto.lat, punto.lon);
  const localidad = ubic.municipio ?? ubic.partido;
  const datos: Partial<Profile> = {
    localidad, provincia: ubic.provincia, partido: ubic.partido,
    direccion_normalizada: `${actual.direccion}, ${localidad}, ${ubic.provincia}`,
    latitud: punto.lat, longitud: punto.lon, direccion_validada_at: new Date().toISOString(),
    ...(postal ? { codigo_postal: postal } : {}),
  };
  const { data, error } = await service.from('profiles').update(datos).eq('id', socioId).select('*').single();
  if (error || !data) return { ok: false, error: 'Error al guardar la dirección' };

  await registrarAccion(createClient(), 'validar_direccion_socio', 'socios', { punto: `${punto.lat},${punto.lon}`, manual: true }, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: data as Profile };
}

// Admin: franjas de entrega habilitadas para el socio (vacío = todas)
export async function guardarFranjasSocio(socioId: string, franjaIds: string[]): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const service = createServiceClient();
  const { error: errBorrar } = await service.from('socio_franjas').delete().eq('socio_id', socioId);
  if (errBorrar) return { ok: false, error: 'Error al guardar. ¿Se ejecutó franjas-por-socio.sql?' };
  if (franjaIds.length > 0) {
    const { error } = await service.from('socio_franjas').insert(franjaIds.map(franja_id => ({ socio_id: socioId, franja_id })));
    if (error) return { ok: false, error: 'Error al guardar las franjas' };
  }

  await registrarAccion(createClient(), 'franjas_socio', 'socios', { franjas: franjaIds.length }, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}

// Admin: marca si el socio está inscripto en el libro de actas (se carga a mano)
export async function marcarLibroActas(socioId: string, inscripto: boolean): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const { error } = await createServiceClient().from('profiles').update({ libro_actas: inscripto }).eq('id', socioId);
  if (error) return { ok: false, error: 'Error al guardar. ¿Se ejecutó dolar-precios-libro-actas.sql?' };

  await registrarAccion(createClient(), inscripto ? 'libro_actas_inscripto' : 'libro_actas_quitado', 'socios', undefined, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}

// Admin: exceptúa al socio del comprobante obligatorio (pide sin adjuntarlo)
export async function marcarSinComprobante(socioId: string, exceptuado: boolean): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const { error } = await createServiceClient().from('profiles').update({ sin_comprobante: exceptuado }).eq('id', socioId);
  if (error) return { ok: false, error: 'Error al guardar. ¿Se ejecutó comprobante-excepcion.sql?' };

  await registrarAccion(createClient(), exceptuado ? 'sin_comprobante_si' : 'sin_comprobante_no', 'socios', undefined, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}

// Admin: habilita o deshabilita la tienda a mano, sin depender del REPROCANN.
// Sirve para excepciones (socio sin certificado cargado todavía). El estado
// REPROCANN no se toca: si después se aprueba/rechaza o vence, el automático manda.
export async function habilitarCompraManual(socioId: string, habilitar: boolean): Promise<ActionResponse> {
  const adminId = await verificarAdmin();
  if (!adminId) return { ok: false, error: 'No autorizado' };

  const service = createServiceClient();
  const { data: target } = await service.from('profiles').select('estado').eq('id', socioId).single();
  if (!target) return { ok: false, error: 'Socio no encontrado' };
  if (habilitar && target.estado !== 'activo') {
    return { ok: false, error: 'El socio está inactivo: activalo antes de habilitarle la tienda' };
  }

  const { error } = await service.from('profiles').update({ compra_habilitada: habilitar }).eq('id', socioId);
  if (error) return { ok: false, error: `Error al actualizar la tienda: ${error.message}` };

  await registrarAccion(createClient(), habilitar ? 'habilitar_compra_manual' : 'deshabilitar_compra_manual', 'socios', undefined, socioId);
  revalidatePath('/admin/socios');
  return { ok: true, data: undefined };
}
