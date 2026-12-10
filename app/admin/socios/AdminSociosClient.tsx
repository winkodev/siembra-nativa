'use client';

import { useState, useMemo, useEffect } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  User, Phone, MapPin, FileText, ShieldCheck, ShieldOff,
  UserCheck, UserX, Store, X, ChevronRight, ExternalLink,
  Loader2, AlertCircle, Clock, Search, Users,
  ShoppingBag, Leaf, Scale, CalendarDays, Plus, Trash2, NotebookPen,
  UserPlus, Mail, KeyRound, Copy, Check, Shield, ScrollText, Sparkles, Gift, Pencil, BookCheck, BookX, MapPinOff, Truck,
} from 'lucide-react';
import type { Profile, FichaSocio, TipoNotaSocio, RolUsuario, FranjaHoraria } from '@/lib/types/database';
import { PageHeader } from '@/components/layout/PageHeader';
import { useBloquearScroll } from '@/lib/hooks/useBloquearScroll';
import { CuponesSocio } from '@/components/admin/CuponesSocio';
import { CuponMasivoModal } from '@/components/admin/CuponMasivoModal';
import { cn, formatFecha, formatGramos, estadoEfectivoReprocann, formatFranja, pasosSocio } from '@/lib/utils';
import {
  toggleEstadoSocio,
  aprobarReprocann,
  rechazarReprocann,
  obtenerCertificadoUrl,
  obtenerFichaSocio,
  agregarNotaSocio,
  eliminarNotaSocio,
  actualizarVencimientoReprocann,
  leerVencimientoCertificado,
  marcarLibroActas,
  marcarSinComprobante,
  guardarFranjasSocio,
} from '@/app/actions/socios';
import { ValidarDireccionModal } from './ValidarDireccionModal';
import { crearUsuario, cambiarPasswordAdmin, regenerarPasswordTemporal, cambiarRolUsuario, eliminarUsuario, editarCuentaUsuario, type ModoAlta } from '@/app/actions/usuarios';

type LoadingKey = `reprocann-${string}` | `estado-${string}` | `tienda-${string}` | `notas-${string}` | `cert-${string}` | `rol-${string}` | `libro-${string}` | `comprob-${string}`;

// Tipos de nota del log interno
const TIPO_NOTA: Record<TipoNotaSocio, { label: string; color: string }> = {
  general:         { label: 'General',         color: 'text-gray-300 bg-gray-500/10 border-gray-500/30' },
  consulta_medica: { label: 'Consulta médica', color: 'text-blue-300 bg-blue-400/10 border-blue-400/30' },
  reprocann:       { label: 'REPROCANN',       color: 'text-green-400 bg-green-400/10 border-green-400/30' },
  pago:            { label: 'Pago',            color: 'text-club-dorado bg-club-dorado/10 border-club-dorado/30' },
};

interface Props {
  socios: Profile[];
  superadmin?: boolean;
  franjas: FranjaHoraria[];                 // franjas de entrega activas
  franjasSocio: Record<string, string[]>;   // habilitadas por socio (sin entrada = todas)
  actividad: Record<string, Actividad>;     // último ingreso y pedidos hechos por socio
  zonaSocio: Record<string, string>;        // zona de entrega según la dirección validada
}

// Dirección validada con el autocompletado (tiene coordenadas para Google Maps)
const ubicacionValidada = (s: Profile) => Boolean(s.direccion_validada_at && s.latitud && s.longitud);

const REPROCANN_LABEL: Record<string, { label: string; color: string }> = {
  pendiente:  { label: 'Pendiente',  color: 'text-yellow-400 bg-yellow-400/10 border-yellow-400/30' },
  aprobado:   { label: 'Aprobado',   color: 'text-green-400  bg-green-400/10  border-green-400/30'  },
  rechazado:  { label: 'Deshabilitado', color: 'text-red-400    bg-red-400/10    border-red-400/30'    },
  vencido:    { label: 'Vencido',    color: 'text-orange-400 bg-orange-400/10 border-orange-400/30' },
};

// Sin revisión del club: "pendiente" se muestra como cargado o sin cargar
function repDe(s: Profile) {
  const e = estadoEfectivoReprocann(s.reprocann_estado, s.reprocann_vencimiento);
  if (e !== 'pendiente') return REPROCANN_LABEL[e] ?? REPROCANN_LABEL.pendiente;
  return s.reprocann_certificado_path
    ? { label: 'REPROCANN cargado', color: 'text-green-400 bg-green-400/10 border-green-400/30' }
    : { label: 'Sin REPROCANN', color: REPROCANN_LABEL.pendiente.color };
}

const ESTADO_LABEL: Record<string, { label: string; color: string }> = {
  activo:   { label: 'Activo',    color: 'text-green-400 bg-green-400/10 border-green-400/30' },
  inactivo: { label: 'Inactivo',  color: 'text-red-400   bg-red-400/10   border-red-400/30'   },
};

// Filtros agrupados por criterio; se combinan entre sí ('' = todos).
// Perfil completo = DNI, teléfono y dirección validada.
type Actividad = { ultimoIngreso: string | null; pedidos: number };
type Cumple = (s: Profile, a: Actividad | undefined) => boolean;
type Grupo = { key: string; label: string; opciones: { value: string; label: string; cumple: Cumple }[] };
const GRUPOS: Grupo[] = [
  { key: 'estado', label: 'Estado', opciones: [
    { value: 'pueden',    label: 'Pueden pedir',    cumple: s => s.compra_habilitada },
    { value: 'falta',     label: 'Les falta algo',  cumple: s => s.estado === 'activo' && !s.compra_habilitada },
    { value: 'inactivos', label: 'Inactivos',       cumple: s => s.estado !== 'activo' },
  ] },
  { key: 'perfil', label: 'Perfil', opciones: [
    { value: 'completo',    label: 'Completo',               cumple: s => pasosSocio(s).perfil },
    { value: 'incompleto',  label: 'Incompleto',             cumple: s => !pasosSocio(s).perfil },
    { value: 'sin_validar', label: 'Sin dirección validada', cumple: s => !pasosSocio(s).validada },
  ] },
  { key: 'terminos', label: 'Términos', opciones: [
    { value: 'si', label: 'Aceptados',   cumple: s => pasosSocio(s).terminos },
    { value: 'no', label: 'Sin aceptar', cumple: s => !pasosSocio(s).terminos },
  ] },
  { key: 'reprocann', label: 'REPROCANN', opciones: [
    { value: 'si', label: 'Cargado',    cumple: s => pasosSocio(s).reprocann },
    { value: 'no', label: 'Sin cargar', cumple: s => !pasosSocio(s).reprocann },
  ] },
  { key: 'actividad', label: 'Actividad', opciones: [
    { value: 'nunca_ingreso', label: 'Nunca ingresaron', cumple: (_, a) => !a?.ultimoIngreso },
    { value: 'nunca_pidio',   label: 'Nunca pidieron',   cumple: (_, a) => !a?.pedidos },
    { value: 'ya_pidio',      label: 'Ya pidieron',      cumple: (_, a) => (a?.pedidos ?? 0) > 0 },
  ] },
];
// Atajo: perfil completo, términos y REPROCANN cargado
const COMPLETOS: Record<string, string> = { perfil: 'completo', terminos: 'si', reprocann: 'si' };
const cumpleTodos = (grupos: Grupo[], sel: Record<string, string>, s: Profile, a: Actividad | undefined) =>
  grupos.every(g => !sel[g.key] || g.opciones.find(o => o.value === sel[g.key])!.cumple(s, a));

function Badge({ text, color }: { text: string; color: string }) {
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full border ${color}`}>
      {text}
    </span>
  );
}

// ------------------------------------------------------------------
// Drawer lateral de detalle del socio
// ------------------------------------------------------------------
function SocioDrawer({
  socio: initial,
  onClose,
  superadmin = false,
  franjas,
  franjasIniciales,
  onFranjas,
  zona,
}: {
  socio: Profile;
  onClose: (updated?: Profile, eliminado?: boolean) => void;
  superadmin?: boolean;   // habilita cambiar rol y eliminar
  franjas: FranjaHoraria[];
  franjasIniciales: string[];
  onFranjas: (ids: string[]) => void;
  zona: string | null;   // null = dirección sin validar
}) {
  // Validar la dirección desde el admin (buscador de Georef)
  const [validando, setValidando] = useState(false);
  // Franjas de entrega habilitadas (ninguna marcada = todas)
  const [franjasSel, setFranjasSel] = useState<string[]>(franjasIniciales);
  const [franjasMsg, setFranjasMsg] = useState<string | null>(null);
  const [guardandoFranjas, setGuardandoFranjas] = useState(false);
  const franjasCambiaron = [...franjasSel].sort().join() !== [...franjasIniciales].sort().join();
  async function handleGuardarFranjas() {
    setGuardandoFranjas(true); setFranjasMsg(null);
    const res = await guardarFranjasSocio(initial.id, franjasSel);
    setGuardandoFranjas(false);
    if (!res.ok) { setFranjasMsg(res.error); return; }
    onFranjas(franjasSel);
    setFranjasMsg('Guardado');
  }
  const [socio, setSocio] = useState<Profile>(initial);
  const [confirmEliminar, setConfirmEliminar] = useState(false);
  // Con el panel abierto, la lista de fondo no scrollea (una sola barra)
  useBloquearScroll();

  // Corregir nombre / email de la cuenta (cualquier admin)
  const [editandoCuenta, setEditandoCuenta] = useState(false);
  const [cuentaNombre, setCuentaNombre] = useState(initial.nombre);
  const [cuentaEmail, setCuentaEmail]   = useState(initial.email ?? '');
  async function handleGuardarCuenta() {
    await run(`rol-${socio.id}`, async () => {
      const res = await editarCuentaUsuario(socio.id, { nombre: cuentaNombre, email: cuentaEmail });
      if (res.ok) {
        setSocio(s => ({ ...s, nombre: cuentaNombre.trim(), email: cuentaEmail.trim().toLowerCase() }));
        setEditandoCuenta(false);
      }
      return res;
    });
  }

  // Superadmin: socio ↔ admin
  async function handleCambiarRol() {
    const nuevo: RolUsuario = socio.rol === 'admin' ? 'socio' : 'admin';
    await run(`rol-${socio.id}`, async () => {
      const res = await cambiarRolUsuario(socio.id, nuevo);
      if (res.ok) setSocio(s => ({ ...s, rol: nuevo, ...(nuevo === 'socio' ? { compra_habilitada: false } : {}) }));
      return res;
    });
  }

  // Superadmin: eliminar definitivamente (solo sin pedidos)
  async function handleEliminar() {
    await run(`rol-${socio.id}`, async () => {
      const res = await eliminarUsuario(socio.id);
      if (res.ok) onClose(socio, true);
      else setConfirmEliminar(false);
      return res;
    });
  }
  const [loading, setLoading] = useState<LoadingKey | null>(null);
  const [error, setError]     = useState<string | null>(null);
  const [certLoading, setCertLoading] = useState(false);

  // Vencimiento REPROCANN editable + cambio de clave de admins
  const [vencimiento, setVencimiento] = useState(initial.reprocann_vencimiento?.slice(0, 10) ?? '');
  const [vencimientoOk, setVencimientoOk] = useState(false);
  // Lectura IA de la fecha del certificado (sugerencia; el admin la confirma con Guardar)
  const [leyendoFecha, setLeyendoFecha] = useState(false);
  const [nuevaPass, setNuevaPass] = useState('');
  const [passOk, setPassOk]       = useState(false);
  // Contraseña temporal regenerada: queda visible hasta cerrar el drawer
  const [passGenerada, setPassGenerada] = useState<{ password: string; email_enviado: boolean } | null>(null);
  const [passCopiada, setPassCopiada]   = useState(false);

  // Ficha de actividad + log de notas (se carga al abrir el drawer)
  const [ficha, setFicha]         = useState<FichaSocio | null>(null);
  const [fichaError, setFichaError] = useState<string | null>(null);
  const [nuevaNota, setNuevaNota] = useState('');
  const [tipoNota, setTipoNota]   = useState<TipoNotaSocio>('general');

  useEffect(() => {
    let vigente = true;
    obtenerFichaSocio(initial.id).then(res => {
      if (!vigente) return;
      if (res.ok) setFicha(res.data);
      else setFichaError(res.error);
    });
    return () => { vigente = false; };
  }, [initial.id]);

  async function run(key: LoadingKey, fn: () => Promise<{ ok: boolean; error?: string }>) {
    setLoading(key);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) setError(res.error ?? 'Error desconocido');
    } finally {
      setLoading(null);
    }
  }

  const busy = (key: LoadingKey) => loading === key;

  async function handleAprobar() {
    await run(`reprocann-${socio.id}`, async () => {
      const res = await aprobarReprocann(socio.id);
      if (res.ok) setSocio(s => ({ ...s, reprocann_estado: 'aprobado' }));
      return res;
    });
  }

  async function handleRevocar() {
    await run(`reprocann-${socio.id}`, async () => {
      const res = await rechazarReprocann(socio.id);
      if (res.ok) setSocio(s => ({ ...s, reprocann_estado: 'rechazado' }));
      return res;
    });
  }

  async function handleGuardarVencimiento() {
    if (!vencimiento) return;
    await run(`reprocann-${socio.id}`, async () => {
      const res = await actualizarVencimientoReprocann(socio.id, vencimiento);
      if (res.ok) {
        setSocio(s => ({
          ...s,
          reprocann_vencimiento: vencimiento,
          ...(res.data.reaprobado ? { reprocann_estado: 'aprobado' as const } : {}),
        }));
        setVencimientoOk(true);
        setTimeout(() => setVencimientoOk(false), 2000);
      }
      return res;
    });
  }

  async function handleLeerFecha() {
    setLeyendoFecha(true);
    setError(null);
    try {
      const res = await leerVencimientoCertificado(socio.id);
      if (!res.ok) setError(res.error);
      else if (!res.data.vencimiento) setError('No se encontró la fecha de vencimiento en el certificado. Cargala a mano.');
      else setVencimiento(res.data.vencimiento);
    } finally {
      setLeyendoFecha(false);
    }
  }

  async function handleCambiarPasswordAdmin() {
    if (nuevaPass.length < 8) { setError('La contraseña debe tener al menos 8 caracteres'); return; }
    await run(`rol-${socio.id}`, async () => {
      const res = await cambiarPasswordAdmin(socio.id, nuevaPass);
      if (res.ok) {
        setNuevaPass('');
        setPassOk(true);
        setTimeout(() => setPassOk(false), 2500);
      }
      return res;
    });
  }

  async function handleRegenerarPassword() {
    await run(`rol-${socio.id}`, async () => {
      const res = await regenerarPasswordTemporal(socio.id);
      if (res.ok) setPassGenerada(res.data);
      return res;
    });
  }

  function handleCopiarPassGenerada() {
    if (!passGenerada) return;
    navigator.clipboard.writeText(passGenerada.password);
    setPassCopiada(true);
    setTimeout(() => setPassCopiada(false), 1500);
  }

  async function handleToggleEstado() {
    const nuevo = socio.estado === 'activo' ? 'inactivo' : 'activo';
    await run(`estado-${socio.id}`, async () => {
      const res = await toggleEstadoSocio(socio.id, nuevo);
      if (res.ok) setSocio(s => ({
        ...s,
        estado: nuevo,
        compra_habilitada: nuevo === 'inactivo' ? false : s.compra_habilitada,
      }));
      return res;
    });
  }


  // Libro de actas: se marca a mano
  async function handleToggleLibro() {
    const inscripto = !socio.libro_actas;
    await run(`libro-${socio.id}`, async () => {
      const res = await marcarLibroActas(socio.id, inscripto);
      if (res.ok) setSocio(s => ({ ...s, libro_actas: inscripto }));
      return res;
    });
  }

  // Excepción al comprobante obligatorio: se marca a mano
  async function handleToggleComprobante() {
    const exceptuado = !socio.sin_comprobante;
    await run(`comprob-${socio.id}`, async () => {
      const res = await marcarSinComprobante(socio.id, exceptuado);
      if (res.ok) setSocio(s => ({ ...s, sin_comprobante: exceptuado }));
      return res;
    });
  }

  async function handleAgregarNota() {
    if (!nuevaNota.trim()) return;
    await run(`notas-${socio.id}`, async () => {
      const res = await agregarNotaSocio(socio.id, tipoNota, nuevaNota);
      if (res.ok) {
        setFicha(f => f ? { ...f, notas: [res.data, ...f.notas] } : f);
        setNuevaNota('');
        setTipoNota('general');
      }
      return res;
    });
  }

  async function handleEliminarNota(notaId: string) {
    await run(`notas-${socio.id}`, async () => {
      const res = await eliminarNotaSocio(notaId);
      if (res.ok) setFicha(f => f ? { ...f, notas: f.notas.filter(n => n.id !== notaId) } : f);
      return res;
    });
  }

  async function handleCertificado() {
    if (!socio.reprocann_certificado_path) return;
    setCertLoading(true);
    setError(null);
    try {
      const res = await obtenerCertificadoUrl(socio.id, socio.reprocann_certificado_path);
      if (res.ok) window.open(res.data.url, '_blank', 'noopener,noreferrer');
      else setError(res.error);
    } finally {
      setCertLoading(false);
    }
  }

  // Estado efectivo: vencido por fecha aunque el cron todavía no lo haya marcado
  const rep = repDe(socio);
  const est = ESTADO_LABEL[socio.estado] ?? ESTADO_LABEL.activo;
  const repKey = `reprocann-${socio.id}` as LoadingKey;
  const estKey = `estado-${socio.id}` as LoadingKey;
  const notKey = `notas-${socio.id}` as LoadingKey;

  const direccionCompleta = [[socio.direccion, socio.piso_depto].filter(Boolean).join(', '), socio.localidad, socio.provincia, socio.codigo_postal]
    .filter(Boolean).join(', ') || null;

  return (
    <>
      {/* Overlay */}
      <div
        className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
        onClick={() => onClose(socio)}
      />

      {/* Drawer */}
      <div className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-md flex flex-col bg-[#083D3A] border-l border-white/10 shadow-2xl">

        {/* Header fijo */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-club-dorado/10 border border-club-dorado/30 flex items-center justify-center shrink-0">
              <span className="text-club-dorado text-sm font-semibold">
                {socio.nombre.charAt(0).toUpperCase()}
              </span>
            </div>
            {editandoCuenta ? (
              /* Corregir nombre y email de la cuenta (no los datos personales) */
              <form onSubmit={e => { e.preventDefault(); handleGuardarCuenta(); }} className="min-w-0 flex-1 space-y-1.5">
                <input value={cuentaNombre} onChange={e => setCuentaNombre(e.target.value)} className="input-club w-full py-1 text-sm" placeholder="Nombre y apellido" autoFocus />
                <input type="email" value={cuentaEmail} onChange={e => setCuentaEmail(e.target.value)} className="input-club w-full py-1 text-xs" placeholder="email@dominio.com" />
                <div className="flex gap-2">
                  <button type="submit" disabled={busy(`rol-${socio.id}` as LoadingKey)}
                    className="px-3 py-1 text-xs rounded-lg bg-club-dorado/15 border border-club-dorado/30 text-club-dorado font-semibold disabled:opacity-50 flex items-center gap-1">
                    {busy(`rol-${socio.id}` as LoadingKey) ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} Guardar
                  </button>
                  <button type="button" onClick={() => setEditandoCuenta(false)} className="px-3 py-1 text-xs rounded-lg border border-white/15 text-muted-foreground hover:text-foreground">Cancelar</button>
                </div>
              </form>
            ) : (
              <div className="min-w-0">
                <p className="font-semibold text-foreground truncate flex items-center gap-1.5">
                  {socio.nombre}
                  <button onClick={() => { setCuentaNombre(socio.nombre); setCuentaEmail(socio.email ?? ''); setEditandoCuenta(true); }}
                    title="Corregir nombre o email de la cuenta" className="p-1 rounded text-muted-foreground hover:text-club-dorado transition-colors">
                    <Pencil className="w-3 h-3" />
                  </button>
                </p>
                <p className="text-xs text-muted-foreground truncate">{socio.email ?? '—'}</p>
              </div>
            )}
          </div>
          <button
            onClick={() => onClose(socio)}
            className="p-2 rounded-lg hover:bg-white/10 text-muted-foreground hover:text-foreground transition-colors shrink-0 ml-2"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Contenido scrollable */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-5">
          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 text-sm">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Datos personales */}
          <section className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Datos personales</p>
            <div className="rounded-xl bg-white/5 p-3 space-y-1.5 text-sm">
              {socio.dni && (
                <div className="flex gap-2">
                  <User className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                  <span className="text-muted-foreground">DNI:</span>
                  <span className="text-foreground font-medium">{socio.dni}</span>
                </div>
              )}
              {socio.telefono && (
                <div className="flex gap-2">
                  <Phone className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                  <span className="text-muted-foreground">Tel:</span>
                  <span className="text-foreground font-medium">{socio.telefono}</span>
                </div>
              )}
              {direccionCompleta && (
                <div className="flex gap-2">
                  <MapPin className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                  <span className="flex-1">
                    <span className="text-foreground font-medium">{direccionCompleta}</span>
                    {socio.indicaciones_entrega && (
                      <span className="block text-xs text-muted-foreground mt-0.5 whitespace-pre-wrap">Indicaciones: {socio.indicaciones_entrega}</span>
                    )}
                    {socio.direccion_validada_at ? (
                      <span className="flex items-center gap-2 text-emerald-400 text-xs mt-0.5">
                        <Check className="w-3 h-3" /> Dirección validada
                        <button onClick={() => setValidando(true)} className="text-muted-foreground hover:text-foreground underline underline-offset-2">Cambiar</button>
                      </span>
                    ) : (
                      <button onClick={() => setValidando(true)}
                        className="mt-1 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-club-dorado/15 border border-club-dorado/30 text-club-dorado hover:bg-club-dorado/25">
                        <MapPin className="w-3 h-3" /> Validar dirección
                      </button>
                    )}
                    {socio.latitud && socio.longitud && (
                      <a
                        href={`https://www.google.com/maps?q=${socio.latitud},${socio.longitud}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-club-dorado text-xs mt-1 hover:text-club-dorado/70 transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" /> Ver en el mapa
                      </a>
                    )}
                  </span>
                </div>
              )}
              {socio.fecha_alta && (
                <div className="flex gap-2">
                  <FileText className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                  <span className="text-muted-foreground">Alta:</span>
                  <span className="text-foreground font-medium">{new Date(socio.fecha_alta).toLocaleDateString('es-AR')}</span>
                </div>
              )}
              {!socio.dni && !socio.telefono && !socio.direccion && (
                <p className="text-muted-foreground italic text-xs">Sin datos adicionales</p>
              )}
            </div>
          </section>

          {/* REPROCANN */}
          <section className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">REPROCANN</p>
            <div className="rounded-xl bg-white/5 p-3 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <Badge text={rep.label} color={rep.color} />
                {socio.reprocann_vencimiento && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {new Date(socio.reprocann_vencimiento).toLocaleDateString('es-AR')}
                  </span>
                )}
              </div>

              {/* Certificado */}
              {socio.reprocann_certificado_path ? (
                <button
                  onClick={handleCertificado}
                  disabled={certLoading}
                  className="flex items-center gap-2 text-sm text-club-dorado hover:text-club-dorado/80 transition-colors disabled:opacity-50"
                >
                  {certLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4" />}
                  Ver certificado
                </button>
              ) : (
                <p className="text-xs text-muted-foreground italic">Sin certificado</p>
              )}

              {/* Vencimiento: lo carga el admin al revisar el certificado (el socio no lo completa) */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-muted-foreground font-medium">Fecha de vencimiento</p>
                  {socio.reprocann_certificado_path && (
                    <button
                      onClick={handleLeerFecha}
                      disabled={leyendoFecha || busy(repKey)}
                      className="flex items-center gap-1 text-[11px] text-club-dorado hover:text-club-dorado/80 transition-colors disabled:opacity-50"
                    >
                      {leyendoFecha ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                      Leer del certificado
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={vencimiento}
                    onChange={e => setVencimiento(e.target.value)}
                    className="input-club flex-1 py-1.5 text-sm"
                  />
                  <button
                    onClick={handleGuardarVencimiento}
                    disabled={busy(repKey) || !vencimiento || vencimiento === (socio.reprocann_vencimiento?.slice(0, 10) ?? '')}
                    className="px-3 py-1.5 text-sm rounded-lg bg-club-dorado/15 hover:bg-club-dorado/25 border border-club-dorado/30 text-club-dorado transition-colors disabled:opacity-40"
                  >
                    {busy(repKey)
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      : vencimientoOk ? <Check className="w-3.5 h-3.5" /> : 'Guardar'}
                  </button>
                </div>
                <p className="text-muted-foreground text-[11px]">
                  {socio.reprocann_vencimiento
                    ? 'Si el REPROCANN estaba vencido y la fecha nueva es futura, se re-aprueba solo.'
                    : 'Revisá el certificado y guardá la fecha de vencimiento para poder aprobar.'}
                </p>
              </div>

              {/* Botones de acción */}
              <div className="flex gap-2 flex-wrap pt-1">
                {socio.reprocann_estado !== 'aprobado' ? (
                  <button
                    onClick={handleAprobar}
                    disabled={busy(repKey) || !socio.reprocann_vencimiento}
                    title={!socio.reprocann_vencimiento ? 'Primero guardá la fecha de vencimiento' : undefined}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-green-500/15 hover:bg-green-500/25 border border-green-500/30 text-green-400 transition-colors disabled:opacity-50"
                  >
                    {busy(repKey) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                    Aprobar
                  </button>
                ) : (
                  <button
                    onClick={handleRevocar}
                    disabled={busy(repKey)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 transition-colors disabled:opacity-50"
                  >
                    {busy(repKey) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldOff className="w-3.5 h-3.5" />}
                    Revocar
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Estado socio + Tienda en fila */}
          <section className="grid grid-cols-2 gap-3">
            {/* Estado */}
            <div className="rounded-xl bg-white/5 p-3 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">
                {socio.rol === 'admin' ? 'Administrador' : 'Socio'}
              </p>
              <Badge text={est.label} color={est.color} />
              <button
                onClick={handleToggleEstado}
                disabled={busy(estKey)}
                className={`w-full flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs rounded-lg border transition-colors disabled:opacity-50 ${
                  socio.estado === 'activo'
                    ? 'bg-red-500/15 hover:bg-red-500/25 border-red-500/30 text-red-400'
                    : 'bg-green-500/15 hover:bg-green-500/25 border-green-500/30 text-green-400'
                }`}
              >
                {busy(estKey) ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : socio.estado === 'activo' ? (
                  <UserX className="w-3.5 h-3.5" />
                ) : (
                  <UserCheck className="w-3.5 h-3.5" />
                )}
                {socio.estado === 'activo' ? 'Desactivar' : 'Activar'}
              </button>
            </div>

            {/* Tienda */}
            <div className="rounded-xl bg-white/5 p-3 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Tienda</p>
              <Store className={`w-5 h-5 ${socio.compra_habilitada ? 'text-green-400' : 'text-muted-foreground'}`} />
              <p className={`text-xs font-medium ${socio.compra_habilitada ? 'text-green-400' : 'text-muted-foreground'}`}>
                {socio.compra_habilitada ? 'Habilitada' : 'Deshabilitada'}
              </p>
              {/* Automática: perfil completo con dirección validada y términos aceptados */}
              <p className="text-xs text-muted-foreground/60">
                {socio.compra_habilitada ? 'Automática' : (() => {
                  const p = pasosSocio(socio);
                  const falta = [!p.datos && 'DNI o teléfono', !p.direccion && 'dirección validada', !p.terminos && 'términos', socio.estado !== 'activo' && 'activarlo'].filter(Boolean);
                  return falta.length ? `Falta: ${falta.join(', ')}` : 'Se habilita sola';
                })()}
              </p>
            </div>

            {/* Términos y condiciones */}
            <div className="rounded-xl bg-white/5 p-3 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Términos</p>
              <ScrollText className={`w-5 h-5 ${socio.terminos_aceptados_at ? 'text-green-400' : 'text-muted-foreground'}`} />
              <p className={`text-xs font-medium ${socio.terminos_aceptados_at ? 'text-green-400' : 'text-muted-foreground'}`}>
                {socio.terminos_aceptados_at ? 'Aceptados' : 'Pendientes'}
              </p>
              <p className="text-xs text-muted-foreground/60">
                {socio.terminos_aceptados_at ? formatFecha(socio.terminos_aceptados_at) : 'Requerido para la tienda'}
              </p>
            </div>

            {/* Libro de actas: check manual */}
            <div className="rounded-xl bg-white/5 p-3 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Libro de actas</p>
              {socio.libro_actas ? <BookCheck className="w-5 h-5 text-green-400" /> : <BookX className="w-5 h-5 text-muted-foreground" />}
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input type="checkbox" checked={Boolean(socio.libro_actas)} disabled={busy(`libro-${socio.id}`)} onChange={handleToggleLibro} />
                <span className={socio.libro_actas ? 'text-green-400' : 'text-muted-foreground'}>{socio.libro_actas ? 'Inscripto' : 'No inscripto'}</span>
                {busy(`libro-${socio.id}`) && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
              </label>
            </div>

            {/* Comprobante: excepción manual al obligatorio */}
            <div className="rounded-xl bg-white/5 p-3 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Comprobante</p>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer" title="Si el club exige comprobante, este socio puede pedir sin adjuntarlo">
                <input type="checkbox" checked={Boolean(socio.sin_comprobante)} disabled={busy(`comprob-${socio.id}`)} onChange={handleToggleComprobante} />
                <span className={socio.sin_comprobante ? 'text-amber-300' : 'text-muted-foreground'}>Sin comprobante obligatorio</span>
                {busy(`comprob-${socio.id}`) && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
              </label>
            </div>
          </section>

          {validando && (
            <ValidarDireccionModal socio={socio} onClose={() => setValidando(false)} onValidada={d => setSocio(s => ({ ...s, ...d }))} />
          )}

          {/* Franjas de entrega habilitadas según la zona del socio */}
          {socio.rol === 'socio' && franjas.length > 0 && (
            <section className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5" /> Franjas de entrega
              </p>
              <div className="rounded-xl bg-white/5 p-3 space-y-2">
                <p className="text-xs text-muted-foreground">
                  Zona: <span className="text-foreground">{zona ?? 'dirección sin validar'}</span>.{' '}
                  {franjasSel.length > 0 ? 'Marcadas a mano: solo puede pedir en esas.'
                    : !zona ? 'Sin marcar: puede elegir todas.'
                    : zona.startsWith('Fuera') ? 'Sin marcar: no puede elegir ninguna.'
                    : zona === 'Sin ubicar' ? 'Sin marcar: puede elegir todas hasta que se ubique.'
                    : 'Sin marcar: usa las de su zona.'}
                </p>
                {franjas.map(f => (
                  <label key={f.id} className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                    <input type="checkbox" checked={franjasSel.includes(f.id)}
                      onChange={() => { setFranjasMsg(null); setFranjasSel(v => v.includes(f.id) ? v.filter(x => x !== f.id) : [...v, f.id]); }} />
                    {formatFranja(f)}
                  </label>
                ))}
                <div className="flex items-center gap-3 pt-1">
                  <button onClick={handleGuardarFranjas} disabled={!franjasCambiaron || guardandoFranjas}
                    className="px-3 py-1.5 text-xs rounded-lg bg-club-dorado/15 border border-club-dorado/30 text-club-dorado font-semibold hover:bg-club-dorado/25 disabled:opacity-40 flex items-center gap-1.5">
                    {guardandoFranjas && <Loader2 className="w-3 h-3 animate-spin" />} Guardar franjas
                  </button>
                  {franjasMsg && <span className={cn('text-xs', franjasMsg === 'Guardado' ? 'text-green-400' : 'text-red-400')}>{franjasMsg}</span>}
                </div>
              </div>
            </section>
          )}

          {/* Contraseña: regenerar temporal (todas las cuentas) y cambio manual (solo admin) */}
          <section className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5" /> Contraseña
            </p>
            <div className="rounded-xl bg-white/5 p-3 space-y-2">
              {passGenerada ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    {passGenerada.email_enviado
                      ? <>Nueva contraseña aplicada y enviada por email a <span className="text-foreground">{socio.email}</span>. Respaldo:</>
                      : <>Nueva contraseña aplicada. El email no salió — compartísela vos:</>}
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-3 py-2 rounded-lg bg-club-verde-claro/20 border border-club-dorado/30 text-club-dorado font-mono text-sm text-center tracking-wider">
                      {passGenerada.password}
                    </code>
                    <button
                      onClick={handleCopiarPassGenerada}
                      className="p-2 rounded-lg border border-club-verde-claro/40 text-muted-foreground hover:text-club-dorado hover:border-club-dorado/40 transition-all"
                      aria-label="Copiar contraseña"
                    >
                      {passCopiada ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </>
              ) : (
                <button
                  onClick={handleRegenerarPassword}
                  disabled={busy(`rol-${socio.id}` as LoadingKey)}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-sm rounded-lg bg-club-dorado/15 hover:bg-club-dorado/25 border border-club-dorado/30 text-club-dorado transition-colors disabled:opacity-50"
                >
                  {busy(`rol-${socio.id}` as LoadingKey)
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <><KeyRound className="w-3.5 h-3.5" /> Generar contraseña nueva y enviar por email</>}
                </button>
              )}
            </div>
          </section>

          {/* Cambio manual (solo cuentas admin) */}
          {socio.rol === 'admin' && (
            <section className="space-y-2">
              <div className="rounded-xl bg-white/5 p-3 space-y-2">
                <input
                  type="password"
                  value={nuevaPass}
                  onChange={e => setNuevaPass(e.target.value)}
                  placeholder="Nueva contraseña (mínimo 8 caracteres)"
                  className="w-full px-3 py-2 text-sm bg-white/5 border border-white/10 rounded-xl text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-club-dorado/40 transition-colors"
                  autoComplete="new-password"
                />
                <div className="flex justify-end">
                  <button
                    onClick={handleCambiarPasswordAdmin}
                    disabled={busy(`rol-${socio.id}` as LoadingKey) || nuevaPass.length < 8}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-club-dorado/15 hover:bg-club-dorado/25 border border-club-dorado/30 text-club-dorado transition-colors disabled:opacity-50"
                  >
                    {busy(`rol-${socio.id}` as LoadingKey)
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      : passOk
                      ? <><Check className="w-3.5 h-3.5" /> Actualizada</>
                      : 'Cambiar contraseña'}
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Superadmin: rol y eliminación */}
          {superadmin && !socio.superadmin && (
            <section className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5" /> Superadmin
              </p>
              <div className="rounded-xl bg-white/5 p-3 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm text-foreground font-medium">
                      {socio.rol === 'admin' ? 'Es administrador' : 'Es socio'}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {socio.rol === 'admin'
                        ? 'Al volver a socio queda con la tienda deshabilitada hasta revisar su REPROCANN.'
                        : 'Como admin ve y opera todo el panel del club.'}
                    </p>
                  </div>
                  <button onClick={handleCambiarRol} disabled={busy(`rol-${socio.id}` as LoadingKey)}
                    className="shrink-0 px-3 py-1.5 text-xs rounded-lg bg-club-dorado/15 hover:bg-club-dorado/25 border border-club-dorado/30 text-club-dorado transition-colors disabled:opacity-50">
                    {busy(`rol-${socio.id}` as LoadingKey)
                      ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      : socio.rol === 'admin' ? 'Volver a socio' : 'Pasar a admin'}
                  </button>
                </div>

                {!confirmEliminar ? (
                  <button onClick={() => setConfirmEliminar(true)}
                    className="flex items-center gap-1.5 text-xs text-red-400/70 hover:text-red-400 transition-colors">
                    <Trash2 className="w-3.5 h-3.5" /> Eliminar usuario definitivamente
                  </button>
                ) : (
                  <div className="rounded-lg bg-red-500/10 border border-red-500/30 p-3 space-y-2">
                    <p className="text-xs text-red-300">
                      Se borra la cuenta, el perfil, sus cupones y notificaciones. No se puede deshacer.
                      Si tiene pedidos no se va a poder: en ese caso desactivalo.
                    </p>
                    <div className="flex gap-2">
                      <button onClick={() => setConfirmEliminar(false)} className="flex-1 py-1.5 text-xs rounded-lg border border-white/15 text-muted-foreground hover:text-foreground">
                        Cancelar
                      </button>
                      <button onClick={handleEliminar} disabled={busy(`rol-${socio.id}` as LoadingKey)}
                        className="flex-1 py-1.5 text-xs rounded-lg bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30 font-semibold disabled:opacity-50">
                        {busy(`rol-${socio.id}` as LoadingKey) ? <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto" /> : 'Sí, eliminar'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Cupones personales (solo socios) */}
          {socio.rol === 'socio' && <CuponesSocio socioId={socio.id} socioNombre={socio.nombre} />}

          {/* Actividad del socio */}
          <section className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Actividad</p>
            {fichaError ? (
              <p className="text-xs text-red-400">{fichaError}</p>
            ) : !ficha ? (
              <div className="rounded-xl bg-white/5 p-6 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-club-dorado" />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-white/5 p-3">
                  <ShoppingBag className="w-3.5 h-3.5 text-club-dorado mb-1" />
                  <p className="text-foreground font-bold text-base leading-none">{ficha.pedidos_total}</p>
                  <p className="text-muted-foreground text-[11px] mt-1">
                    Pedidos ({ficha.pedidos_entregados} entregado{ficha.pedidos_entregados !== 1 ? 's' : ''})
                  </p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <Leaf className="w-3.5 h-3.5 text-club-dorado mb-1" />
                  <p className="text-foreground font-bold text-base leading-none">{formatGramos(ficha.gramos_retirados)}</p>
                  <p className="text-muted-foreground text-[11px] mt-1">
                    Retirados{ficha.unidades_retiradas > 0 ? ` + ${ficha.unidades_retiradas} u.` : ''}
                  </p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <Scale className="w-3.5 h-3.5 text-club-dorado mb-1" />
                  <p className="text-foreground font-bold text-base leading-none">{formatGramos(ficha.promedio_gramos)}</p>
                  <p className="text-muted-foreground text-[11px] mt-1">Promedio por entrega</p>
                </div>
                <div className="rounded-xl bg-white/5 p-3">
                  <CalendarDays className="w-3.5 h-3.5 text-club-dorado mb-1" />
                  <p className="text-foreground font-bold text-base leading-none">
                    {ficha.ultimo_pedido ? formatFecha(ficha.ultimo_pedido) : '—'}
                  </p>
                  <p className="text-muted-foreground text-[11px] mt-1">Último pedido</p>
                </div>
              </div>
            )}
          </section>

          {/* Log de notas internas */}
          <section className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
              <NotebookPen className="w-3.5 h-3.5" /> Notas internas
            </p>

            {/* Alta de nota */}
            <div className="rounded-xl bg-white/5 p-3 space-y-2">
              <div className="flex gap-1 flex-wrap">
                {(Object.keys(TIPO_NOTA) as TipoNotaSocio[]).map(t => (
                  <button
                    key={t}
                    onClick={() => setTipoNota(t)}
                    className={cn(
                      'px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all',
                      tipoNota === t
                        ? TIPO_NOTA[t].color
                        : 'text-muted-foreground/60 border-white/10 hover:text-muted-foreground'
                    )}
                  >
                    {TIPO_NOTA[t].label}
                  </button>
                ))}
              </div>
              <textarea
                value={nuevaNota}
                onChange={e => setNuevaNota(e.target.value)}
                placeholder="Ej: consulta médica del 14/08, ajuste de dosis..."
                rows={2}
                className="w-full px-3 py-2 text-sm bg-white/5 border border-white/10 rounded-xl text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:border-club-dorado/40 transition-colors"
              />
              <div className="flex justify-end">
                <button
                  onClick={handleAgregarNota}
                  disabled={busy(notKey) || !nuevaNota.trim()}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg bg-club-dorado/15 hover:bg-club-dorado/25 border border-club-dorado/30 text-club-dorado transition-colors disabled:opacity-50"
                >
                  {busy(notKey) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Agregar nota
                </button>
              </div>
            </div>

            {/* Historial */}
            {ficha && ficha.notas.length > 0 && (
              <div className="space-y-2">
                {ficha.notas.map(n => (
                  <div key={n.id} className="rounded-xl bg-white/5 p-3 group">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2">
                        <Badge text={TIPO_NOTA[n.tipo]?.label ?? n.tipo} color={TIPO_NOTA[n.tipo]?.color ?? TIPO_NOTA.general.color} />
                        <span className="text-[11px] text-muted-foreground">
                          {formatFecha(n.created_at, "dd MMM yyyy · HH:mm")}
                        </span>
                      </div>
                      <button
                        onClick={() => handleEliminarNota(n.id)}
                        disabled={busy(notKey)}
                        className="p-1 rounded text-muted-foreground/40 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-all"
                        aria-label="Eliminar nota"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-sm text-foreground whitespace-pre-wrap">{n.contenido}</p>
                  </div>
                ))}
              </div>
            )}
            {ficha && ficha.notas.length === 0 && (
              <p className="text-xs text-muted-foreground italic px-1">Sin notas todavía.</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------
// Página principal
// ------------------------------------------------------------------
export function AdminSociosClient({ socios: initialSocios, superadmin = false, franjas, franjasSocio: franjasIniciales, actividad, zonaSocio }: Props) {
  const [franjasSocio, setFranjasSocio] = useState(franjasIniciales);
  const [socios, setSocios] = useState<Profile[]>(initialSocios);
  const [selected, setSelected] = useState<Profile | null>(null);
  const [search, setSearch] = useState('');
  const [tipo, setTipo] = useState<'socios' | 'admins'>('socios');
  const [sel, setSel] = useState<Record<string, string>>({});
  const hayFiltros = Object.values(sel).some(Boolean);
  // Filtro de zona: las zonas que aparecen en los socios (fuera de zona, todas juntas)
  const grupos = useMemo<Grupo[]>(() => {
    const zonaDe = (id: string) => { const z = zonaSocio[id] ?? 'Dirección sin validar'; return z.startsWith('Fuera de zona') ? 'Fuera de zona' : z; };
    const nombres = Array.from(new Set(socios.filter(x => x.rol === 'socio').map(x => zonaDe(x.id)))).sort();
    return [...GRUPOS, { key: 'zona', label: 'Zona', opciones: nombres.map(n => ({ value: n, label: n, cumple: (x: Profile) => zonaDe(x.id) === n })) }];
  }, [socios, zonaSocio]);
  const esCompletos = Object.keys(COMPLETOS).every(k => sel[k] === COMPLETOS[k]) && Object.keys(sel).filter(k => sel[k]).length === 3;
  const [modalCrear, setModalCrear] = useState(false);
  const [modalCupon, setModalCupon] = useState(false);

  // Sincronizar con los datos frescos del servidor tras crear un usuario
  useEffect(() => { setSocios(initialSocios); }, [initialSocios]);

  // Abrir el drawer del socio si se llega con ?socio=<id> (deep-link desde el dashboard).
  // Se atiende UNA vez y se limpia la URL: antes, cada revalidación del server
  // (aprobar REPROCANN, habilitar tienda) volvía a disparar este efecto y
  // reabría el drawer con el socio del deep-link en vez del que estaba abierto.
  const searchParams = useSearchParams();
  const router = useRouter();
  useEffect(() => {
    const id = searchParams.get('socio');
    if (!id) return;
    const s = initialSocios.find(x => x.id === id);
    if (s) setSelected(s);
    router.replace('/admin/socios', { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  function handleClose(updated?: Profile, eliminado = false) {
    if (updated && eliminado) setSocios(prev => prev.filter(s => s.id !== updated.id));
    else if (updated) setSocios(prev => prev.map(s => s.id === updated.id ? updated : s));
    setSelected(null);
  }

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return socios.filter(s => {
      // Admins: solo la búsqueda. Socios: búsqueda y filtros combinados
      if (tipo === 'admins') {
        if (s.rol !== 'admin') return false;
      } else {
        if (s.rol !== 'socio') return false;
        if (!cumpleTodos(grupos, sel, s, actividad[s.id])) return false;
      }
      return !q
        || s.nombre.toLowerCase().includes(q)
        || (s.email ?? '').toLowerCase().includes(q)
        || (s.dni ?? '').includes(q);
    });
  }, [socios, search, tipo, sel, actividad, grupos]);

  const totalSocios = socios.filter(s => s.rol === 'socio').length;

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Users className="w-5 h-5" />}
        title="Socios"
        subtitle={`${totalSocios} socio${totalSocios !== 1 ? 's' : ''} registrado${totalSocios !== 1 ? 's' : ''}`}
        action={
          <div className="flex gap-2">
            <button onClick={() => setModalCupon(true)} className="btn-secondary text-sm px-4 py-2.5 flex items-center gap-2">
              <Gift className="w-4 h-4" /> Cupón para todos
            </button>
            <button onClick={() => setModalCrear(true)} className="btn-primary text-sm px-5 py-2.5">
              <UserPlus className="w-4 h-4" /> Crear usuario
            </button>
          </div>
        }
      />

      {/* Toolbar: búsqueda y socios o admins */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar por nombre, email o DNI..."
            className="input-club w-full pl-9 py-2.5 text-sm"
          />
        </div>
        <div className="flex gap-1 p-1 glass-card rounded-xl w-fit">
          {([['socios', 'Socios', socios.filter(x => x.rol === 'socio').length], ['admins', 'Admins', socios.filter(x => x.rol === 'admin').length]] as const).map(([k, label, n]) => (
            <button key={k} onClick={() => setTipo(k)}
              className={cn('px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap',
                tipo === k ? 'bg-club-dorado text-club-verde shadow-dorado-sm' : 'text-muted-foreground hover:text-foreground')}>
              {label} <span className="opacity-60">{n}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Filtros de socios: uno por criterio, combinables */}
      {tipo === 'socios' && (
        <div className="glass-card rounded-xl p-3 flex flex-wrap items-end gap-3">
          {grupos.map(g => (
            <label key={g.key} className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-widest text-muted-foreground">{g.label}</span>
              <select value={sel[g.key] ?? ''} onChange={e => setSel(v => ({ ...v, [g.key]: e.target.value }))}
                className={cn('input-club py-1.5 pr-8 text-xs bg-club-verde-medio cursor-pointer', sel[g.key] && 'border-club-dorado/60 text-club-dorado')}>
                <option value="">Todos</option>
                {g.opciones.map(o => (
                  <option key={o.value} value={o.value}>
                    {o.label} ({socios.filter(x => x.rol === 'socio' && o.cumple(x, actividad[x.id])).length})
                  </option>
                ))}
              </select>
            </label>
          ))}
          <div className="flex items-center gap-2 ml-auto">
            <button onClick={() => setSel(esCompletos ? {} : COMPLETOS)}
              className={cn('px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors',
                esCompletos ? 'bg-club-dorado text-club-verde border-club-dorado' : 'border-club-dorado/40 text-club-dorado hover:bg-club-dorado/10')}>
              Completos 100%
            </button>
            {hayFiltros && (
              <button onClick={() => setSel({})} className="px-3 py-1.5 rounded-lg text-xs text-muted-foreground hover:text-foreground">
                Limpiar
              </button>
            )}
          </div>
        </div>
      )}
      {tipo === 'socios' && hayFiltros && (
        <p className="text-xs text-muted-foreground -mt-2">{filtered.length} socio{filtered.length === 1 ? '' : 's'} con estos filtros</p>
      )}

      {filtered.length === 0 ? (
        <div className="glass-card p-16 text-center">
          <Users className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
          <p className="text-muted-foreground text-sm">
            {socios.length === 0 ? 'No hay socios registrados.' : 'Sin resultados para este filtro.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(socio => {
            const est = ESTADO_LABEL[socio.estado] ?? ESTADO_LABEL.activo;
            return (
              <button
                key={socio.id}
                onClick={() => setSelected(socio)}
                className="w-full text-left glass-card rounded-xl px-4 py-3.5 flex items-center gap-4 border border-transparent hover:border-club-dorado/25 transition-all group"
              >
                <div className="w-10 h-10 rounded-full bg-club-dorado/10 border border-club-dorado/25 flex items-center justify-center shrink-0">
                  <span className="text-club-dorado text-sm font-bold">
                    {socio.nombre.charAt(0).toUpperCase()}
                  </span>
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">{socio.nombre}</p>
                  <p className="text-xs text-muted-foreground truncate">{socio.email ?? '—'}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {socio.rol === 'admin' ? (
                    <Badge text="Admin" color="text-club-dorado bg-club-dorado/10 border-club-dorado/30" />
                  ) : (
                    <>
                      <span className="hidden sm:contents">
                        <Badge text={est.label} color={est.color} />
                      </span>
                      {/* Ubicación validada en Google Maps */}
                      <span title={ubicacionValidada(socio) ? 'Ubicación validada en Google Maps' : 'Ubicación sin validar'}>
                        {ubicacionValidada(socio) ? <MapPin className="w-4 h-4 text-green-400" /> : <MapPinOff className="w-4 h-4 text-muted-foreground/50" />}
                      </span>
                      {/* Libro de actas */}
                      <span title={socio.libro_actas ? 'Inscripto en el libro de actas' : 'No inscripto en el libro de actas'}>
                        {socio.libro_actas ? <BookCheck className="w-4 h-4 text-green-400" /> : <BookX className="w-4 h-4 text-muted-foreground/50" />}
                      </span>
                      <SemaforoSocio socio={socio} />
                    </>
                  )}
                </div>

                <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-club-dorado transition-colors shrink-0" />
              </button>
            );
          })}
        </div>
      )}

      {/* key por socio: evita que estado sensible (contraseña generada) persista al cambiar de socio */}
      {selected && (
        <SocioDrawer key={selected.id} socio={selected} onClose={handleClose} superadmin={superadmin}
          franjas={franjas} franjasIniciales={franjasSocio[selected.id] ?? []} zona={zonaSocio[selected.id] ?? null}
          onFranjas={ids => setFranjasSocio(m => ({ ...m, [selected.id]: ids }))} />
      )}
      {modalCrear && <CrearUsuarioModal onClose={() => setModalCrear(false)} />}
      {modalCupon && <CuponMasivoModal onClose={() => setModalCupon(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------
// Modal: crear usuario (socio o admin) por invitación o contraseña
// ------------------------------------------------------------------
function CrearUsuarioModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [nombre, setNombre]   = useState('');
  const [email, setEmail]     = useState('');
  const [rol, setRol]         = useState<RolUsuario>('socio');
  const [modo, setModo]       = useState<ModoAlta>('invitacion');
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState<string | null>(null);
  // Resultado del alta: password temporal generada (null si fue invitación)
  // y si el email salió automáticamente
  const [resultado, setResultado] = useState<{ password: string | null; email_enviado: boolean } | null>(null);
  const [copiado, setCopiado] = useState(false);

  const handleCrear = async () => {
    setLoading(true);
    setError(null);
    const res = await crearUsuario(nombre, email, rol, modo);
    setLoading(false);
    if (!res.ok) { setError(res.error); return; }
    setResultado(res.data);
    // OJO: no refrescar acá — el refresh puede remontar la página y cerrar
    // el modal con la contraseña temporal en pantalla. Se refresca al cerrar.
  };

  // Cierra el modal y recién ahí actualiza la lista de socios
  const handleCerrar = () => {
    if (resultado) router.refresh();
    onClose();
  };

  const handleCopiar = () => {
    if (!resultado?.password) return;
    navigator.clipboard.writeText(resultado.password);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="glass-card w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-avigea text-xl text-foreground">
            {resultado ? 'Usuario creado' : 'Crear usuario'}
          </h2>
          <button onClick={handleCerrar} className="text-muted-foreground hover:text-foreground transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {resultado ? (
          /* Pantalla de éxito */
          <div className="space-y-4">
            {resultado.password ? (
              <>
                {resultado.email_enviado ? (
                  <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-sm">
                    <Mail className="w-5 h-5 shrink-0 mt-0.5" />
                    <p>Le enviamos la contraseña temporal por email a <span className="font-semibold">{email}</span>. Acá la tenés de respaldo:</p>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    Compartile esta contraseña temporal a <span className="text-foreground font-semibold">{email}</span>.
                    Es la única vez que se muestra.
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-4 py-3 rounded-xl bg-club-verde-claro/20 border border-club-dorado/30 text-club-dorado font-mono text-lg text-center tracking-wider">
                    {resultado.password}
                  </code>
                  <button
                    onClick={handleCopiar}
                    className="p-3 rounded-xl border border-club-verde-claro/40 text-muted-foreground hover:text-club-dorado hover:border-club-dorado/40 transition-all"
                    aria-label="Copiar contraseña"
                  >
                    {copiado ? <Check className="w-5 h-5 text-emerald-400" /> : <Copy className="w-5 h-5" />}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-sm">
                <Mail className="w-5 h-5 shrink-0 mt-0.5" />
                <p>
                  Invitación enviada a <span className="font-semibold">{email}</span>.
                  Al abrir el link del correo va a definir su contraseña y entrar directo.
                </p>
              </div>
            )}
            {resultado.password && (
              <p className="text-xs text-muted-foreground">
                Si se pierde, no hace falta verla de nuevo: desde la ficha del socio
                (Cambiar contraseña) podés generarle una nueva cuando quieras.
              </p>
            )}
            <button onClick={handleCerrar} className="btn-primary w-full py-3">Listo</button>
          </div>
        ) : (
          /* Formulario de alta */
          <div className="space-y-4">
            <div>
              <label className="text-sm text-foreground/70 font-medium mb-1.5 block">Nombre *</label>
              <input value={nombre} onChange={e => setNombre(e.target.value)}
                className="input-club w-full" placeholder="Nombre y apellido" />
            </div>
            <div>
              <label className="text-sm text-foreground/70 font-medium mb-1.5 block">Email *</label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                className="input-club w-full" placeholder="persona@email.com" />
            </div>

            {/* Rol */}
            <div>
              <label className="text-sm text-foreground/70 font-medium mb-1.5 block">Rol</label>
              <div className="grid grid-cols-2 gap-2">
                {([['socio', 'Socio', User], ['admin', 'Administrador', Shield]] as const).map(([valor, label, Icono]) => (
                  <button
                    key={valor}
                    onClick={() => setRol(valor)}
                    className={cn(
                      'flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium border transition-all',
                      rol === valor
                        ? 'bg-club-dorado text-club-verde border-club-dorado shadow-dorado-sm'
                        : 'bg-club-verde-claro/15 text-muted-foreground border-white/10 hover:border-club-dorado/40'
                    )}
                  >
                    <Icono className="w-4 h-4" /> {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Modo de alta */}
            <div>
              <label className="text-sm text-foreground/70 font-medium mb-1.5 block">Acceso</label>
              <div className="space-y-2">
                <button
                  onClick={() => setModo('invitacion')}
                  className={cn(
                    'w-full flex items-start gap-3 p-3 rounded-xl border text-left transition-all',
                    modo === 'invitacion'
                      ? 'border-club-dorado/50 bg-club-dorado/10'
                      : 'border-white/10 bg-club-verde-claro/10 hover:border-club-dorado/30'
                  )}
                >
                  <Mail className={cn('w-4 h-4 mt-0.5 shrink-0', modo === 'invitacion' ? 'text-club-dorado' : 'text-muted-foreground')} />
                  <span>
                    <span className="block text-sm font-medium text-foreground">Invitación por email</span>
                    <span className="block text-xs text-muted-foreground mt-0.5">
                      Recibe un correo con un link para definir su contraseña.
                    </span>
                  </span>
                </button>
                <button
                  onClick={() => setModo('password')}
                  className={cn(
                    'w-full flex items-start gap-3 p-3 rounded-xl border text-left transition-all',
                    modo === 'password'
                      ? 'border-club-dorado/50 bg-club-dorado/10'
                      : 'border-white/10 bg-club-verde-claro/10 hover:border-club-dorado/30'
                  )}
                >
                  <KeyRound className={cn('w-4 h-4 mt-0.5 shrink-0', modo === 'password' ? 'text-club-dorado' : 'text-muted-foreground')} />
                  <span>
                    <span className="block text-sm font-medium text-foreground">Contraseña temporal</span>
                    <span className="block text-xs text-muted-foreground mt-0.5">
                      Se genera una clave y se la compartís vos (WhatsApp, etc.).
                    </span>
                  </span>
                </button>
              </div>
            </div>

            {error && (
              <div className="px-3 py-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-sm">{error}</div>
            )}

            <div className="flex gap-3 pt-1">
              <button onClick={onClose} className="btn-secondary flex-1 py-3">Cancelar</button>
              <button onClick={handleCrear} disabled={loading || !nombre.trim() || !email.trim()} className="btn-primary flex-1 py-3">
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <><UserPlus className="w-4 h-4" /> Crear</>}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Semáforo del socio: lo que tiene que completar para operar ──
// Cuatro íconos independientes, verde o rojo cada uno por su propio criterio:
// datos personales, certificado REPROCANN aprobado, términos aceptados y tienda.
// Habilitar la tienda a mano NO pone en verde el REPROCANN (son criterios distintos).

function SemaforoSocio({ socio }: { socio: Profile }) {
  type Semaforo = 'ok' | 'pendiente' | 'falta';
  const datosOk    = pasosSocio(socio).perfil;
  const terminosOk = Boolean(socio.terminos_aceptados_at);
  const tiendaOk   = socio.compra_habilitada;

  // REPROCANN (sin revisión del club): verde cargado o aprobado; rojo sin cargar, deshabilitado o vencido
  const repEstado = estadoEfectivoReprocann(socio.reprocann_estado, socio.reprocann_vencimiento);
  const rep: Semaforo =
    repEstado === 'aprobado' || (repEstado === 'pendiente' && socio.reprocann_certificado_path) ? 'ok'
    : 'falta';
  const repLabel =
    rep === 'ok' ? 'REPROCANN cargado'
    : repEstado === 'vencido' ? 'REPROCANN vencido'
    : repEstado === 'rechazado' ? 'REPROCANN deshabilitado'
    : 'Sin certificado REPROCANN';

  const items: { estado: Semaforo; Icono: typeof User; label: string }[] = [
    { estado: datosOk ? 'ok' : 'falta',    Icono: User,       label: datosOk ? 'Perfil completo, dirección validada' : 'Perfil incompleto (DNI, teléfono o dirección validada)' },
    { estado: rep,                         Icono: FileText,   label: repLabel },
    { estado: terminosOk ? 'ok' : 'falta', Icono: ScrollText, label: terminosOk ? 'Términos aceptados' : 'Términos sin aceptar' },
    { estado: tiendaOk ? 'ok' : 'falta',   Icono: Store,      label: tiendaOk ? 'Puede pedir' : 'Todavía no puede pedir' },
  ];

  const color: Record<Semaforo, string> = {
    ok:        'text-green-400 bg-green-400/10 border-green-400/30',
    pendiente: 'text-amber-400 bg-amber-400/10 border-amber-400/30',
    falta:     'text-red-400 bg-red-400/10 border-red-400/30',
  };

  return (
    <div className="flex items-center gap-1" aria-label="Estado del socio">
      {items.map(({ estado, Icono, label }, i) => (
        <span
          key={i}
          title={label}
          className={cn('w-6 h-6 rounded-md border flex items-center justify-center', color[estado])}
        >
          <Icono className="w-3.5 h-3.5" />
        </span>
      ))}
    </div>
  );
}
