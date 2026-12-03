'use client';

import { useState, useMemo, useTransition } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShoppingBag, ChevronDown, Clock, Loader2, Search, Receipt, ExternalLink,
  Printer, CalendarClock, PackageCheck, Check, MapPin, Copy, Undo2, AlertTriangle, Package, Plus, MessageSquare,
} from 'lucide-react';
import { cn, formatFecha, formatGramos, formatNumeroPedido, formatPrecio, labelTipo, labelCategoriaProducto, badgePedido } from '@/lib/utils';
import { cambiarEstadoPedido, verComprobante, marcarCheckPedido, revertirEstadoPedido, type TipoCheck } from '@/app/actions/pedidos';
import { PageHeader } from '@/components/layout/PageHeader';
import { PedidoManualModal, BolsasModal } from './PedidoModales';
import { ReprogramarModal, MensajeModal } from './PedidoAcciones';
import type { EstadoPedido, FranjaHoraria } from '@/lib/types/database';

const labelEstado: Record<EstadoPedido, string> = {
  pendiente: 'Pendiente',
  aprobado:  'Listo',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

// A qué estado vuelve cada uno al revertir (superadmin); espeja la action
const reversionDe: Record<EstadoPedido, EstadoPedido> = {
  pendiente: 'pendiente',
  aprobado:  'pendiente',
  entregado: 'aprobado',
  cancelado: 'pendiente',
};

// Transiciones de estado permitidas
type EstadoDestino = Exclude<EstadoPedido, 'pendiente'>;
const transiciones: Record<EstadoPedido, EstadoDestino[]> = {
  pendiente: ['aprobado', 'cancelado'],
  aprobado:  ['entregado', 'cancelado'],
  entregado: [],
  cancelado: [],
};

const stagger = { hidden: {}, visible: { transition: { staggerChildren: 0.05 } } };
const fadeUp  = { hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } };

interface PedidoItemAdmin {
  id: string;
  cantidad_gramos: number | null;
  cantidad_unidades: number | null;
  geneticas: { nombre: string; tipo: string } | null;
  productos: { nombre: string; categoria: string } | null;
}

export interface PedidoAdmin {
  id: string;
  numero: number | null;
  socio_id: string;              // para contar los pedidos de cada socio
  estado: EstadoPedido;
  created_at: string;
  notas: string | null;
  comprobante_path: string | null;
  comprobante_subido_at: string | null;
  entrega_franja: string | null;
  monto_total: number | null;
  monto_envio: number | null;
  monto_descuento: number | null;
  monto_cupon: number | null;
  entrega_fecha: string | null;   // YYYY-MM-DD elegido por el socio o reprogramado
  // Pedido cargado por un admin para alguien sin cuenta
  manual: boolean;
  cliente_nombre: string | null;
  cliente_direccion: string | null;
  // Controles previos a la aprobación
  armado_at: string | null;
  comprobante_ok_at: string | null;
  armado: { nombre: string } | null;
  comprobante_ok: { nombre: string } | null;
  pedido_items: PedidoItemAdmin[];
  profiles: {
    nombre: string;
    dni: string | null;
    telefono: string | null;
    direccion: string | null;
    piso_depto: string | null;
    indicaciones_entrega?: string | null;
    localidad: string | null;
    provincia: string | null;
    codigo_postal: string | null;
    latitud: number | null;
    longitud: number | null;
  } | null;
}

// Datos de presentación de un item, sea genética (gramos) o producto (unidades)
function itemDisplay(item: PedidoItemAdmin) {
  if (item.geneticas) {
    return {
      nombre:   item.geneticas.nombre,
      sub:      labelTipo(item.geneticas.tipo),
      cantidad: formatGramos(item.cantidad_gramos ?? 0),
    };
  }
  return {
    nombre:   item.productos?.nombre ?? 'Producto',
    sub:      labelCategoriaProducto(item.productos?.categoria ?? 'otro'),
    cantidad: `${item.cantidad_unidades ?? 0} u.`,
  };
}

// Filtros: estados + "Por armar" (pendientes con pago comprobado y sin armar)
type Filtro = EstadoPedido | 'todos' | 'armar';

const filtrosEstado: { label: string; value: Filtro }[] = [
  { label: 'Todos',     value: 'todos'     },
  { label: 'Pendiente', value: 'pendiente' },
  { label: 'Por armar', value: 'armar'     },
  { label: 'Listo',     value: 'aprobado'  },
  { label: 'Entregado', value: 'entregado' },
  { label: 'Cancelado', value: 'cancelado' },
];

// Pago comprobado por el club pero todavía sin armar
function esPorArmar(p: PedidoAdmin): boolean {
  return p.estado === 'pendiente' && !!p.comprobante_ok_at && !p.armado_at;
}

// Presets de período para la vista "Todos"
type Periodo = 'todo' | 'hoy' | '7' | '30' | 'rango';

// Nombre a mostrar: el socio, o el cliente libre si es un pedido manual
export function nombrePedido(p: PedidoAdmin): string {
  return p.manual ? (p.cliente_nombre ?? 'Pedido manual') : (p.profiles?.nombre ?? 'Socio');
}

// Genética disponible para cargar un pedido manual
export interface GeneticaDisponible { genetica_id: string; nombre: string; tipo: string; stock_total_gramos: number; precio_gramo: number | null }

// Fecha local YYYY-MM-DD
function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function AdminPedidosClient({ pedidos: pedidosIniciales, filtroInicial, superadmin = false, geneticas = [], franjas = [], bloqueos = [] }: {
  pedidos: PedidoAdmin[];
  filtroInicial?: string;  // llega por query param (?filtro=armar) desde el dashboard
  superadmin?: boolean;    // habilita "Revertir estado"
  geneticas?: GeneticaDisponible[];  // para el pedido manual
  franjas?: FranjaHoraria[];         // activas, para reprogramar
  bloqueos?: { fecha: string; franja_id: string | null }[];  // días sin entregas
}) {
  const [pedidos, setPedidos]     = useState(pedidosIniciales);

  // Número de pedido de cada socio (1 = primero). No cuentan cancelados ni pedidos manuales.
  const numeroDelSocio = useMemo(() => {
    const out = new Map<string, number>();
    const porSocio = new Map<string, number>();
    for (const p of [...pedidos].filter(p => !p.manual && p.estado !== 'cancelado').sort((a, b) => (a.created_at < b.created_at ? -1 : 1))) {
      const n = (porSocio.get(p.socio_id) ?? 0) + 1;
      porSocio.set(p.socio_id, n);
      out.set(p.id, n);
    }
    return out;
  }, [pedidos]);
  const [modalManual, setModalManual] = useState(false);
  const [modalBolsas, setModalBolsas] = useState(false);
  // Confirmación antes de entregar o cancelar (son cambios que no se deshacen con un clic)
  const [confirmar, setConfirmar] = useState<{ pedidoId: string; estado: EstadoDestino; numero: number | null } | null>(null);
  const [revirtiendo, setRevirtiendo] = useState<string | null>(null);

  const handleRevertir = (pedidoId: string) => {
    setRevirtiendo(pedidoId);
    setError(null);
    startTransition(async () => {
      const res = await revertirEstadoPedido(pedidoId);
      setRevirtiendo(null);
      if (!res.ok) { setError(res.error); return; }
      setPedidos(prev => prev.map(p => p.id === pedidoId
        ? { ...p, estado: res.data.estado, ...(res.data.estado === 'aprobado' ? { fecha_entregado: null } : {}) }
        : p));
    });
  };
  const [expandido, setExpandido] = useState<string | null>(null);
  // Arranca con el filtro pedido por URL; si no, muestra lo accionable
  const [filtro, setFiltro]       = useState<Filtro>(() => {
    if (filtrosEstado.some(f => f.value === filtroInicial)) return filtroInicial as Filtro;
    return pedidosIniciales.some(p => p.estado === 'pendiente') ? 'pendiente' : 'todos';
  });
  // Pedidos armados en esta sesión: siguen visibles en "Por armar" hasta que se
  // aprueben o se cambie de filtro, para que el que armó lo apruebe ahí mismo
  const [reciénArmados, setReciénArmados] = useState<Set<string>>(new Set());
  const [busqueda, setBusqueda]   = useState('');
  // Feedback del botón "Copiar datos" de entrega
  const [copiadoId, setCopiadoId] = useState<string | null>(null);
  async function copiarDatosEntrega(pedidoId: string, texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiadoId(pedidoId);
      setTimeout(() => setCopiadoId(null), 1500);
    } catch { /* sin permiso de portapapeles: el admin copia a mano */ }
  }
  const [periodo, setPeriodo]     = useState<Periodo>('todo');
  const [desde, setDesde]         = useState('');
  const [hasta, setHasta]         = useState('');
  const [pending, startTransition] = useTransition();
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError]         = useState<string | null>(null);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();

    // Límite inferior del período (solo aplica en la vista "Todos")
    let minFecha: Date | null = null;
    let maxFecha: Date | null = null;
    if (filtro === 'todos') {
      const hoy = new Date();
      if (periodo === 'hoy') {
        minFecha = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
      } else if (periodo === '7' || periodo === '30') {
        minFecha = new Date(hoy);
        minFecha.setDate(hoy.getDate() - parseInt(periodo));
      } else if (periodo === 'rango') {
        if (desde) minFecha = new Date(`${desde}T00:00:00`);
        if (hasta) maxFecha = new Date(`${hasta}T23:59:59.999`);
      }
    }

    return pedidos.filter(p => {
      if (filtro === 'armar') {
        const pegado = reciénArmados.has(p.id) && p.estado === 'pendiente';
        if (!esPorArmar(p) && !pegado) return false;
      } else if (filtro !== 'todos' && p.estado !== filtro) return false;
      if (minFecha && new Date(p.created_at) < minFecha) return false;
      if (maxFecha && new Date(p.created_at) > maxFecha) return false;
      if (!q) return true;
      return nombrePedido(p).toLowerCase().includes(q)
        || (p.profiles?.dni ?? '').includes(q);
    }).sort((a, b) => {
      // Pedidos activos: primero los que se entregan antes (sin fecha al final); el resto, más recientes primero
      const activo = filtro === 'pendiente' || filtro === 'armar' || filtro === 'aprobado';
      if (activo) {
        const fa = a.entrega_fecha ?? '9999-12-31', fb = b.entrega_fecha ?? '9999-12-31';
        if (fa !== fb) return fa < fb ? -1 : 1;
        return a.created_at < b.created_at ? -1 : 1;
      }
      return a.created_at < b.created_at ? 1 : -1;
    });
  }, [pedidos, filtro, busqueda, periodo, desde, hasta, reciénArmados]);

  const handleCambiarEstado = (pedidoId: string, nuevoEstado: EstadoDestino) => {
    setLoadingId(pedidoId);
    setError(null);
    startTransition(async () => {
      const res = await cambiarEstadoPedido(pedidoId, nuevoEstado);
      setLoadingId(null);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setPedidos(prev => prev.map(p => p.id === pedidoId ? { ...p, estado: nuevoEstado } : p));
    });
  };

  const handleCheck = (pedidoId: string, tipo: TipoCheck, marcar: boolean) => {
    setError(null);
    startTransition(async () => {
      const res = await marcarCheckPedido(pedidoId, tipo, marcar);
      if (!res.ok) { setError(res.error); return; }
      if (tipo === 'armado') setReciénArmados(prev => { const s = new Set(prev); marcar ? s.add(pedidoId) : s.delete(pedidoId); return s; });
      setPedidos(prev => prev.map(p => p.id !== pedidoId ? p : ({
        ...(tipo === 'armado'
          ? { ...p, armado_at: res.data.at, armado: res.data.nombre ? { nombre: res.data.nombre } : null }
          : { ...p, comprobante_ok_at: res.data.at, comprobante_ok: res.data.nombre ? { nombre: res.data.nombre } : null }),
        // Con los dos controles, el servidor lo pasa solo a Listo
        estado: res.data.estado,
      })));
    });
  };

  // Reprogramar entrega (admin): nueva franja + fecha, avisa al socio
  const [reprogramando, setReprogramando] = useState<PedidoAdmin | null>(null);
  // Mensaje del club al socio sobre un pedido
  const [mensajeA, setMensajeA] = useState<PedidoAdmin | null>(null);

  const handleVerComprobante = (pedidoId: string) => {
    setError(null);
    startTransition(async () => {
      const res = await verComprobante(pedidoId);
      if (!res.ok) { setError(res.error); return; }
      // Signed URL de 5 minutos: se abre en pestaña nueva
      window.open(res.data.url, '_blank', 'noopener');
    });
  };

  return (
    <motion.div variants={stagger} initial="hidden" animate="visible" className="space-y-5">

      <PageHeader
        icon={<ShoppingBag className="w-5 h-5" />}
        title="Pedidos"
        subtitle={`${pedidos.length} pedido${pedidos.length !== 1 ? 's' : ''} en total`}
        action={
          <div className="flex gap-2">
            {filtro === 'armar' && filtrados.length > 0 && (
              <button onClick={() => setModalBolsas(true)} className="btn-secondary text-sm px-4 py-2.5 flex items-center gap-2">
                <Package className="w-4 h-4" /> Armar en bolsas
              </button>
            )}
            <button onClick={() => setModalManual(true)} className="btn-primary text-sm px-4 py-2.5 flex items-center gap-2">
              <Plus className="w-4 h-4" /> Pedido manual
            </button>
          </div>
        }
      />

      <>
        {modalManual && <PedidoManualModal key="m-manual" geneticas={geneticas} onClose={() => setModalManual(false)} />}
        {modalBolsas && <BolsasModal key="m-bolsas" pedidos={filtrados} onClose={() => setModalBolsas(false)} />}
        {reprogramando && (
          <ReprogramarModal key="m-reprog" pedido={reprogramando} franjas={franjas} bloqueos={bloqueos}
            onClose={() => setReprogramando(null)}
            onDone={(entrega_franja, entrega_fecha) => {
              setPedidos(prev => prev.map(p => p.id === reprogramando.id ? { ...p, entrega_franja, entrega_fecha } : p));
              setReprogramando(null);
            }} />
        )}
        {mensajeA && <MensajeModal key="m-msg" pedido={mensajeA} onClose={() => setMensajeA(null)} />}
      </>

      {/* Toolbar: búsqueda + filtros */}
      <motion.div variants={fadeUp} className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
            placeholder="Buscar por socio o DNI..."
            className="input-club w-full pl-9 py-2.5 text-sm"
          />
        </div>
        <div className="flex gap-1 p-1 glass-card rounded-xl w-fit overflow-x-auto">
          {filtrosEstado.map(f => {
            const count = f.value === 'todos'
              ? pedidos.length
              : f.value === 'armar'
              ? pedidos.filter(esPorArmar).length
              : pedidos.filter(p => p.estado === f.value).length;
            return (
              <button
                key={f.value}
                onClick={() => { setFiltro(f.value); setReciénArmados(new Set()); }}
                className={cn(
                  'px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 whitespace-nowrap',
                  filtro === f.value
                    ? 'bg-club-dorado text-club-verde shadow-dorado-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {f.label} <span className="opacity-60">{count}</span>
              </button>
            );
          })}
        </div>
      </motion.div>

      {/* Filtro de período (solo en la vista "Todos") */}
      {filtro === 'todos' && (
        <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
          className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 p-1 glass-card rounded-xl w-fit">
            {([['todo', 'Todo'], ['hoy', 'Hoy'], ['7', 'Últimos 7 días'], ['30', 'Últimos 30 días'], ['rango', 'Rango']] as const).map(([valor, label]) => (
              <button
                key={valor}
                onClick={() => setPeriodo(valor)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 whitespace-nowrap',
                  periodo === valor
                    ? 'bg-club-dorado text-club-verde shadow-dorado-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {periodo === 'rango' && (
            <div className="flex items-center gap-2">
              <input type="date" value={desde} max={hasta || undefined}
                onChange={e => setDesde(e.target.value)}
                className="input-club py-1.5 text-xs" aria-label="Desde" />
              <span className="text-muted-foreground text-xs">a</span>
              <input type="date" value={hasta} min={desde || undefined}
                onChange={e => setHasta(e.target.value)}
                className="input-club py-1.5 text-xs" aria-label="Hasta" />
            </div>
          )}
        </motion.div>
      )}

      {error && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
          className="px-4 py-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-sm">
          {error}
        </motion.div>
      )}

      {filtrados.length === 0 ? (
        <motion.div variants={fadeUp} className="glass-card p-16 text-center">
          <ShoppingBag className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground">
            {pedidos.length === 0 ? 'Todavía no hay pedidos.' : 'No hay pedidos con este filtro.'}
          </p>
        </motion.div>
      ) : (
        <div className="space-y-2.5">
          {filtrados.map(pedido => {
            const abierto     = expandido === pedido.id;
            const totalGramos = pedido.pedido_items.reduce((s, i) => s + (i.cantidad_gramos ?? 0), 0);
            const siguientes  = transiciones[pedido.estado];
            const inicial     = nombrePedido(pedido).charAt(0).toUpperCase();

            return (
              <motion.div
                key={pedido.id}
                variants={fadeUp}
                className={cn(
                  'glass-card overflow-hidden border transition-colors',
                  abierto ? 'border-club-dorado/30' : 'border-transparent hover:border-club-dorado/20'
                )}
              >
                {/* Fila principal */}
                <button
                  onClick={() => setExpandido(abierto ? null : pedido.id)}
                  className="w-full flex items-center gap-4 px-4 sm:px-5 py-3.5 text-left"
                >
                  {/* Avatar */}
                  <div className="w-10 h-10 rounded-full bg-club-dorado/10 border border-club-dorado/25 flex items-center justify-center shrink-0">
                    <span className="text-club-dorado text-sm font-bold">{inicial}</span>
                  </div>

                  {/* Socio + fecha */}
                  <div className="flex-1 min-w-0">
                    <p className="text-foreground font-semibold text-sm truncate">
                      {nombrePedido(pedido)}
                      {pedido.manual ? (
                        <span className="ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded-full border border-club-dorado/40 text-club-dorado bg-club-dorado/10">Manual</span>
                      ) : pedido.profiles?.dni && (
                        <span className="text-muted-foreground font-normal text-xs ml-2">DNI {pedido.profiles.dni}</span>
                      )}
                    </p>
                    <p className="text-muted-foreground text-xs flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className="text-club-dorado/80 font-semibold">{formatNumeroPedido(pedido.numero)}</span>
                      <span className="text-muted-foreground/40">·</span>
                      <Clock className="w-3 h-3" />
                      {formatFecha(pedido.created_at)}
                      <span className="text-muted-foreground/40">·</span>
                      {pedido.pedido_items.length} ítem{pedido.pedido_items.length !== 1 ? 's' : ''}
                      {/* Día de entrega en la fila: rojo si ya pasó, dorado si es hoy */}
                      {pedido.entrega_franja && (pedido.estado === 'pendiente' || pedido.estado === 'aprobado') && (() => {
                        const hoy = hoyISO();
                        const vencida = pedido.entrega_fecha != null && pedido.entrega_fecha < hoy;
                        const esHoy   = pedido.entrega_fecha === hoy;
                        return (
                          <span className={cn(
                            'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border font-medium',
                            vencida ? 'text-red-400 border-red-400/30 bg-red-400/10'
                            : esHoy ? 'text-club-dorado border-club-dorado/40 bg-club-dorado/10'
                            : 'text-foreground/80 border-white/15 bg-white/5'
                          )}>
                            <CalendarClock className="w-3 h-3" />
                            {esHoy ? 'Hoy' : vencida ? 'Vencida' : 'Entrega'}: {pedido.entrega_franja}
                          </span>
                        );
                      })()}
                      {/* Cuántos pedidos lleva el socio: destaca el primero */}
                      {numeroDelSocio.has(pedido.id) && (
                        numeroDelSocio.get(pedido.id) === 1
                          ? <span className="inline-flex items-center px-1.5 py-0.5 rounded-md border font-semibold text-club-dorado border-club-dorado/40 bg-club-dorado/10">Primer pedido</span>
                          : <span className="inline-flex items-center px-1.5 py-0.5 rounded-md border font-medium text-foreground/70 border-white/15 bg-white/5">Pedido n.º {numeroDelSocio.get(pedido.id)}</span>
                      )}
                    </p>
                  </div>

                  {/* Controles de preparación: rojo pendiente / verde listo */}
                  {pedido.estado === 'pendiente' && (
                    <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                      <span
                        title={pedido.armado_at ? `Armado por ${pedido.armado?.nombre ?? 'admin'}` : 'Pedido sin armar'}
                        className={cn(
                          'inline-flex p-1.5 rounded-lg border',
                          pedido.armado_at
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                            : 'bg-red-500/10 border-red-500/25 text-red-400'
                        )}
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                      </span>
                      <span
                        title={pedido.comprobante_ok_at ? `Comprobante chequeado por ${pedido.comprobante_ok?.nombre ?? 'admin'}` : 'Comprobante sin chequear'}
                        className={cn(
                          'inline-flex p-1.5 rounded-lg border',
                          pedido.comprobante_ok_at
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                            : 'bg-red-500/10 border-red-500/25 text-red-400'
                        )}
                      >
                        <Receipt className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  )}

                  {/* Comprobante cargado (indicador, ya no pendiente) */}
                  {pedido.estado !== 'pendiente' && pedido.comprobante_path && (
                    <span title="Comprobante de pago cargado" className="hidden sm:inline-flex p-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 shrink-0">
                      <Receipt className="w-3.5 h-3.5" />
                    </span>
                  )}

                  {/* Gramos de flores (si hay) */}
                  {totalGramos > 0 && (
                    <span className="hidden sm:inline-flex px-2.5 py-1 rounded-lg bg-club-dorado/10 border border-club-dorado/20 text-club-dorado text-xs font-bold shrink-0">
                      {formatGramos(totalGramos)}
                    </span>
                  )}

                  {/* Estado */}
                  <span className={cn('px-2.5 py-1 rounded-full text-xs font-bold shrink-0', badgePedido(pedido.estado))}>
                    {labelEstado[pedido.estado]}
                  </span>

                  <ChevronDown className={cn(
                    'w-4 h-4 text-muted-foreground shrink-0 transition-transform duration-200',
                    abierto && 'rotate-180'
                  )} />
                </button>

                {/* Detalle expandible */}
                <AnimatePresence initial={false}>
                  {abierto && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      transition={{ duration: 0.25, ease: 'easeInOut' }}
                      className="overflow-hidden"
                    >
                      <div className="border-t border-club-verde-claro/20">
                        {/* Items */}
                        <div className="divide-y divide-club-verde-claro/10">
                          {pedido.pedido_items.map(item => {
                            const d = itemDisplay(item);
                            // Cantidad pegada al nombre: el que arma lee "10 g · Onora" de un vistazo
                            return (
                              <div key={item.id} className="flex items-center gap-3 px-5 py-3">
                                <span className="shrink-0 min-w-[4.5rem] text-center px-2.5 py-1.5 rounded-lg bg-club-dorado/15 border border-club-dorado/40 text-club-dorado font-bold text-base tabular-nums">
                                  {d.cantidad}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-foreground text-base font-semibold leading-tight truncate">{d.nombre}</p>
                                  <p className="text-muted-foreground text-xs">{d.sub}</p>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Notas + acciones */}
                        <div className="px-5 py-4 bg-club-dorado/5 space-y-4">
                          {totalGramos > 0 && (
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-muted-foreground">Total de flores</span>
                              <span className="text-club-dorado font-bold text-sm">{formatGramos(totalGramos)}</span>
                            </div>
                          )}

                          {pedido.monto_total != null && pedido.monto_total > 0 && (
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-muted-foreground">
                                Total a abonar
                                {(pedido.monto_envio ?? 0) > 0 && ` · envío ${formatPrecio(pedido.monto_envio!)}`}
                                {(pedido.monto_descuento ?? 0) > 0 && (
                                  <span className="text-emerald-400"> · descuento −{formatPrecio(pedido.monto_descuento!)}</span>
                                )}
                                {(pedido.monto_cupon ?? 0) > 0 && (
                                  <span className="text-club-dorado"> · cupón −{formatPrecio(pedido.monto_cupon!)}</span>
                                )}
                              </span>
                              <span className="text-club-dorado font-bold text-sm">{formatPrecio(pedido.monto_total)}</span>
                            </div>
                          )}

                          {/* Datos de entrega: dirección y contacto del socio */}
                          {(() => {
                            // Manual: solo nombre y dirección libres; sin teléfono ni mapa
                            const p = pedido.manual ? null : pedido.profiles;
                            const dir = pedido.manual
                              ? (pedido.cliente_direccion ?? '')
                              : [
                                  [p?.direccion, p?.piso_depto].filter(Boolean).join(', '),
                                  p?.localidad, p?.provincia, p?.codigo_postal,
                                ].filter(Boolean).join(' · ');
                            if (!dir && !p?.telefono) return null;
                            return (
                              <div className="rounded-xl bg-club-verde-claro/15 border border-club-verde-claro/25 px-3 py-2.5 space-y-1">
                                {dir && (
                                  <p className="text-xs flex items-start gap-1.5">
                                    <MapPin className="w-3.5 h-3.5 text-club-dorado shrink-0 mt-0.5" />
                                    <span className="text-foreground">{dir}</span>
                                  </p>
                                )}
                                {/* Indicaciones del socio para quien entrega */}
                                {p?.indicaciones_entrega && (
                                  <p className="text-xs text-amber-200/90 pl-5 whitespace-pre-wrap">Indicaciones: {p.indicaciones_entrega}</p>
                                )}
                                <div className="flex items-center gap-4 pl-5 flex-wrap">
                                  {p?.telefono && (
                                    <span className="text-xs text-muted-foreground">Tel: {p.telefono}</span>
                                  )}
                                  {p?.latitud && p?.longitud && (
                                    <a
                                      href={`https://www.google.com/maps?q=${p.latitud},${p.longitud}`}
                                      target="_blank" rel="noopener noreferrer"
                                      className="text-xs text-club-dorado hover:text-club-dorado/70 transition-colors inline-flex items-center gap-1"
                                    >
                                      <ExternalLink className="w-3 h-3" /> Ver en el mapa
                                    </a>
                                  )}
                                  {/* Copia nombre, teléfono, dirección completa y mapa, listo para pegar al cadete */}
                                  <button
                                    type="button"
                                    onClick={() => copiarDatosEntrega(pedido.id, [
                                      p?.nombre,
                                      p?.telefono ? `Tel: ${p.telefono}` : null,
                                      [[p?.direccion, p?.piso_depto].filter(Boolean).join(', '), p?.localidad, p?.provincia, p?.codigo_postal].filter(Boolean).join(', ') || null,
                                      p?.indicaciones_entrega ? `Indicaciones: ${p.indicaciones_entrega}` : null,
                                      p?.latitud && p?.longitud ? `Mapa: https://www.google.com/maps?q=${p.latitud},${p.longitud}` : null,
                                    ].filter(Boolean).join('\n'))}
                                    className="text-xs text-club-dorado hover:text-club-dorado/70 transition-colors inline-flex items-center gap-1 ml-auto"
                                  >
                                    {copiadoId === pedido.id
                                      ? <><Check className="w-3 h-3" /> Copiado</>
                                      : <><Copy className="w-3 h-3" /> Copiar datos</>}
                                  </button>
                                </div>
                              </div>
                            );
                          })()}

                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <p className="text-muted-foreground text-xs flex items-center gap-1.5">
                              <CalendarClock className="w-3.5 h-3.5 text-club-dorado" />
                              <span className="text-foreground/70 font-medium">Entrega: </span>
                              {pedido.entrega_franja ?? 'Sin horario'}
                            </p>
                            {(pedido.estado === 'pendiente' || pedido.estado === 'aprobado') && franjas.length > 0 && (
                              <button onClick={() => setReprogramando(pedido)} className="text-xs text-club-dorado hover:text-club-dorado/80 inline-flex items-center gap-1">
                                <CalendarClock className="w-3.5 h-3.5" /> Reprogramar
                              </button>
                            )}
                          </div>

                          {/* Nota del socio + responderle */}
                          {(pedido.notas || !pedido.manual) && (
                            <div className="flex items-start justify-between gap-3">
                              {pedido.notas ? (
                                <p className="text-muted-foreground text-xs">
                                  <span className="text-foreground/70 font-medium">Nota del socio: </span>
                                  {pedido.notas}
                                </p>
                              ) : <span />}
                              {!pedido.manual && (
                                <button onClick={() => setMensajeA(pedido)} className="shrink-0 text-xs text-club-dorado hover:text-club-dorado/80 inline-flex items-center gap-1">
                                  <MessageSquare className="w-3.5 h-3.5" /> {pedido.notas ? 'Responder' : 'Escribir al socio'}
                                </button>
                              )}
                            </div>
                          )}

                          {/* Comprobante de pago */}
                          <div className="flex items-center justify-between gap-3">
                            {pedido.comprobante_path ? (
                              <>
                                <span className="flex items-center gap-1.5 text-emerald-400 text-xs">
                                  <Receipt className="w-3.5 h-3.5" />
                                  Comprobante cargado
                                  {pedido.comprobante_subido_at && ` el ${formatFecha(pedido.comprobante_subido_at)}`}
                                </span>
                                <button
                                  onClick={() => handleVerComprobante(pedido.id)}
                                  disabled={pending}
                                  className="shrink-0 px-3 py-1.5 rounded-xl border border-club-dorado/30 text-club-dorado text-xs font-medium hover:bg-club-dorado/10 transition-all flex items-center gap-1.5"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" /> Ver comprobante
                                </button>
                              </>
                            ) : (
                              <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
                                <Receipt className="w-3.5 h-3.5" />
                                Sin comprobante de pago
                              </span>
                            )}
                          </div>

                          {/* Controles obligatorios antes de aprobar */}
                          {pedido.estado === 'pendiente' && (
                            <div className="space-y-2 pt-1">
                              <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
                                Controles previos
                              </p>
                              {([
                                ['armado', 'Armado', PackageCheck, pedido.armado_at, pedido.armado?.nombre],
                                ['comprobante', 'Comprobante chequeado', Receipt, pedido.comprobante_ok_at, pedido.comprobante_ok?.nombre],
                              ] as const).map(([tipo, label, Icono, at, nombre]) => (
                                <button
                                  key={tipo}
                                  onClick={() => handleCheck(pedido.id, tipo, !at)}
                                  disabled={pending}
                                  className={cn(
                                    'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-left transition-all disabled:opacity-60',
                                    at
                                      ? 'bg-emerald-500/10 border-emerald-500/30'
                                      : 'bg-red-500/5 border-red-500/25 hover:border-red-500/40'
                                  )}
                                >
                                  <span className={cn(
                                    'w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all',
                                    at ? 'bg-emerald-500 border-emerald-500' : 'border-red-400/50'
                                  )}>
                                    {at && <Check className="w-3.5 h-3.5 text-white" />}
                                  </span>
                                  <Icono className={cn('w-4 h-4 shrink-0', at ? 'text-emerald-400' : 'text-red-400')} />
                                  <span className="flex-1 min-w-0">
                                    <span className={cn('block text-sm font-medium', at ? 'text-emerald-300' : 'text-foreground')}>
                                      {label}
                                    </span>
                                    <span className="block text-[11px] text-muted-foreground truncate">
                                      {at
                                        ? `${nombre ?? 'Admin'} · ${formatFecha(at, "dd MMM · HH:mm")}`
                                        : 'Pendiente de control'}
                                    </span>
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="flex gap-2 flex-wrap items-center">
                            {/* Vista imprimible (PDF vía diálogo del navegador) */}
                            <a
                              href={`/imprimir/pedido/${pedido.id}`}
                              target="_blank"
                              rel="noopener"
                              className="px-4 py-2 rounded-xl text-sm font-semibold border border-club-verde-claro/40 text-muted-foreground hover:text-foreground hover:border-club-dorado/40 transition-all flex items-center gap-1.5"
                            >
                              <Printer className="w-4 h-4" /> Imprimir
                            </a>
                          </div>

                          {siguientes.length > 0 && (
                            <div className="flex gap-2 flex-wrap">
                              {siguientes.map(estado => {
                                // Aprobar exige los dos controles marcados
                                const bloqueado = estado === 'aprobado'
                                  && (!pedido.armado_at || !pedido.comprobante_ok_at);
                                return (
                                  <button
                                    key={estado}
                                    onClick={() => estado === 'aprobado'
                                      ? handleCambiarEstado(pedido.id, estado)
                                      : setConfirmar({ pedidoId: pedido.id, estado, numero: pedido.numero })}
                                    disabled={(pending && loadingId === pedido.id) || bloqueado}
                                    title={bloqueado ? 'Marcá los controles previos para habilitar la aprobación' : undefined}
                                    className={cn(
                                      'px-4 py-2 rounded-xl text-sm font-semibold transition-all border',
                                      estado === 'aprobado'  && 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/25',
                                      estado === 'entregado' && 'bg-club-dorado/15 text-club-dorado border-club-dorado/30 hover:bg-club-dorado/25',
                                      estado === 'cancelado' && 'bg-red-500/15 text-red-400 border-red-500/30 hover:bg-red-500/25',
                                      ((pending && loadingId === pedido.id) || bloqueado) && 'opacity-40 cursor-not-allowed hover:bg-transparent'
                                    )}
                                  >
                                    {pending && loadingId === pedido.id
                                      ? <Loader2 className="w-4 h-4 animate-spin" />
                                      : `Marcar ${labelEstado[estado].toLowerCase()}`
                                    }
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {/* Superadmin: deshacer el último cambio de estado */}
                          {superadmin && pedido.estado !== 'pendiente' && (
                            <button
                              onClick={() => handleRevertir(pedido.id)}
                              disabled={pending && revirtiendo === pedido.id}
                              className="text-xs text-muted-foreground hover:text-amber-300 transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                              title={
                                pedido.estado === 'entregado' ? 'Vuelve a Listo (el stock no cambia)'
                                : pedido.estado === 'aprobado' ? 'Vuelve a Pendiente y devuelve el stock descontado'
                                : 'Reabre el pedido como Pendiente'
                              }
                            >
                              {pending && revirtiendo === pedido.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                              Revertir a {labelEstado[reversionDe[pedido.estado]].toLowerCase()} (superadmin)
                            </button>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Confirmación de entregar / cancelar */}
      <AnimatePresence>
        {confirmar && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={() => setConfirmar(null)}>
            <motion.div initial={{ opacity: 0, scale: 0.9, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ type: 'spring', damping: 18, stiffness: 320 }}
              onClick={e => e.stopPropagation()}
              className="glass-card w-full max-w-sm p-6 text-center space-y-4">
              {confirmar.estado === 'entregado'
                ? <PackageCheck className="w-10 h-10 text-club-dorado mx-auto" />
                : <AlertTriangle className="w-10 h-10 text-red-400 mx-auto" />}
              <p className="text-foreground font-semibold">
                ¿Marcar el pedido {formatNumeroPedido(confirmar.numero)} como {labelEstado[confirmar.estado].toLowerCase()}?
              </p>
              <p className="text-muted-foreground text-xs">
                {confirmar.estado === 'entregado'
                  ? 'Se registra la fecha de entrega y se avisa al socio.'
                  : 'Se libera el stock reservado y el cupón si tenía. El socio no recibe aviso automático.'}
              </p>
              <div className="flex gap-3">
                <button onClick={() => setConfirmar(null)} className="btn-secondary flex-1 py-2.5">Volver</button>
                <button
                  onClick={() => { handleCambiarEstado(confirmar.pedidoId, confirmar.estado); setConfirmar(null); }}
                  className={cn(
                    'flex-1 py-2.5 rounded-xl font-semibold border transition-all',
                    confirmar.estado === 'entregado'
                      ? 'bg-club-dorado/20 text-club-dorado border-club-dorado/30 hover:bg-club-dorado/30'
                      : 'bg-red-500/20 text-red-400 border-red-500/30 hover:bg-red-500/30'
                  )}
                >
                  Sí, marcar {labelEstado[confirmar.estado].toLowerCase()}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
