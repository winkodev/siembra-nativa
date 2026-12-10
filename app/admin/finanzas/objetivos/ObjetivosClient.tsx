'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { AlertTriangle, ChevronDown, Leaf, Loader2, Settings2, Target, X } from 'lucide-react';
import { cn, formatGramos, formatPrecio } from '@/lib/utils';
import { PageHeader } from '@/components/layout/PageHeader';
import { FinanzasTabs } from '../FinanzasTabs';
import { cambiarReponer, guardarAguinaldoPersona, guardarReservaAguinaldo } from '@/app/actions/personal';
import { etiquetaPeriodo } from '@/lib/personal';
import type { ReservaAguinaldo } from '@/lib/types/database';
import type { Objetivos, resumenObjetivos } from '@/lib/objetivos';

const stagger = { hidden: {}, visible: { transition: { staggerChildren: 0.05 } } };
const fadeUp  = { hidden: { opacity: 0, y: 12 }, visible: { opacity: 1, y: 0, transition: { duration: 0.3 } } };
const COLOR = { verde: 'text-emerald-400', amarillo: 'text-amber-300', rojo: 'text-red-400' };
const BORDE = { verde: 'border-emerald-400/60', amarillo: 'border-amber-300/60', rojo: 'border-red-400/60' };
const pesos = (n: number) => formatPrecio(Math.round(n));
const RESERVA: Record<ReservaAguinaldo, { label: string; nota: string }> = {
  gradual: { label: 'De a poco', nota: 'Se junta de a poco; entero desde el mes anterior al pago' },
  entero:  { label: 'Entero desde el principio', nota: 'Todo el aguinaldo del semestre, desde el primer día' },
  no:      { label: 'No contarlo', nota: 'No cuenta en Objetivos' },
};
const usd = (n: number) => `US$ ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function ObjetivosClient({ objetivos: o, resumen }: { objetivos: Objetivos | null; resumen: ReturnType<typeof resumenObjetivos> | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [configAguinaldo, setConfigAguinaldo] = useState(false);

  const alternar = (id: string, reponer: boolean) => startTransition(async () => {
    const r = await cambiarReponer(id, reponer);
    setError(r.ok ? null : r.error);
    router.refresh();
  });

  const hayUsd = o != null && (o.usd.necesario > 0 || o.usd.disponible > 0);

  return (
    <motion.div variants={stagger} initial="hidden" animate="visible" className="space-y-6">
      <PageHeader icon={<Target className="w-5 h-5" />} title="Gestión y finanzas" subtitle="Objetivos: cuánta plata hay que juntar · solo superadmin" />
      <FinanzasTabs />

      {error && <div className="px-4 py-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-sm flex items-center justify-between">{error}<button onClick={() => setError(null)}><X className="w-4 h-4" /></button></div>}
      {!o || !resumen ? (
        <motion.div variants={fadeUp} className="glass-card p-5 flex items-center gap-3 text-red-300"><AlertTriangle className="w-5 h-5 shrink-0" /><p className="text-sm">No se pudieron cargar los objetivos. ¿Se ejecutó gastos-fijos-moneda.sql en Supabase?</p></motion.div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <motion.div variants={fadeUp} className={cn('glass-card p-5 border-l-4', BORDE[resumen.color])}>
              <p className="text-muted-foreground text-xs mb-1">Hay que juntar</p>
              <p className="text-foreground font-bold text-2xl">{pesos(o.necesario)}</p>
              {hayUsd && <p className="text-foreground font-bold text-lg">{usd(o.usd.necesario)}</p>}
              <p className={cn('text-sm font-semibold mt-1', COLOR[resumen.color])}>
                {resumen.color === 'verde' ? 'Alcanza con lo que hay'
                  : resumen.faltaUsd > 0 && resumen.faltaReal === 0 ? 'Faltan dólares' : 'No alcanza'}
              </p>
            </motion.div>
            <Disponible titulo="Real" grande monto={resumen.real} falta={resumen.faltaReal} sobra={resumen.real - resumen.necesarioReal} dolares={hayUsd ? o.usd : null}
              nota={`Incluye ${o.pendientes.pedidos} pedido${o.pendientes.pedidos === 1 ? '' : 's'} pendiente${o.pendientes.pedidos === 1 ? '' : 's'}; reponerlos cuesta ${pesos(o.pendientes.reponer)}. Sale solo si se cancelan.`} />
            <Disponible titulo="Confirmado" monto={o.confirmado} falta={resumen.faltaConfirmado} sobra={o.confirmado - o.necesario} dolares={null}
              nota="Lo que ya está en las cuentas" />
          </div>

          <motion.div variants={fadeUp} className="glass-card divide-y divide-club-verde-claro/15">
            <Grupo titulo="Guardar para reponer stock" etiqueta="ahorro" total={o.reponer} detalle={[]}
              nota={`No es un gasto a pagar: es la plata a apartar para volver a comprar lo vendido. Gramos vendidos de lotes con costo, al último costo${o.dolar ? `; lo comprado en dólares, al blue de hoy (${formatPrecio(o.dolar)})` : ''}. Detalle abajo`} />
            <Grupo titulo="Próximos sueldos" etiqueta="pago" total={o.sueldos.total} detalle={o.sueldos.detalle} nota="Menos retiros y pagos hechos" />
            <Grupo titulo="Reserva de aguinaldo" etiqueta="pago" total={o.aguinaldo.total} detalle={o.aguinaldo.detalle} nota={RESERVA[o.aguinaldoConfig.reserva].nota}
              accion={<button onClick={() => setConfigAguinaldo(true)} title="Configurar aguinaldo" className="p-1.5 rounded-lg text-muted-foreground hover:text-club-dorado hover:bg-white/5"><Settings2 className="w-4 h-4" /></button>} />
            <Grupo titulo="Gastos fijos" etiqueta="pago" total={o.fijos.total} detalle={o.fijos.detalle} nota="Tareas mensuales de Gestión con monto, hasta fin del mes que viene" />
          </motion.div>

          {hayUsd && (
            <motion.div variants={fadeUp} className="glass-card divide-y divide-club-verde-claro/15">
              <div className="px-5 py-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
                <span className="text-foreground">Hay que juntar en dólares <b className="tabular-nums">{usd(o.usd.necesario)}</b></span>
                <span className="text-foreground">Disponible <b className="tabular-nums">{usd(o.usd.disponible)}</b></span>
                {o.usd.necesario > o.usd.disponible && <span className="text-red-400 font-semibold">Faltan {usd(o.usd.necesario - o.usd.disponible)}</span>}
              </div>
              <Grupo titulo="Gastos fijos" etiqueta="pago" total={o.usd.fijos.total} detalle={o.usd.fijos.detalle} formato={usd} />
            </motion.div>
          )}

          <motion.div variants={fadeUp} className="glass-card p-5 space-y-3">
            <h3 className="font-avigea text-base text-foreground flex items-center gap-2"><Leaf className="w-4 h-4 text-club-dorado" /> Reposición por genética</h3>
            {o.reposicion.length === 0 ? (
              <p className="text-muted-foreground text-sm py-6 text-center">Todavía no hay ingresos con costo. Los lotes ya cargados no cuentan.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-widest text-muted-foreground border-b border-club-verde-claro/20">
                      {['Cuenta', 'Genética', 'Gramos', 'Último costo', 'Total'].map((h, i) => <th key={h} className={cn('py-2 pr-3 font-semibold', i < 2 ? 'text-left' : 'text-right')}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-club-verde-claro/10 tabular-nums">
                    {o.reposicion.map(r => (
                      <tr key={r.genetica_id} className={cn(!r.reponer && 'opacity-50')}>
                        <td className="py-2"><input type="checkbox" checked={r.reponer} disabled={pending} onChange={e => alternar(r.genetica_id, e.target.checked)} title="Incluir en la reposición" /></td>
                        <td className="py-2 text-foreground">{r.nombre}</td>
                        <td className="py-2 pr-3 text-right text-muted-foreground">{formatGramos(r.gramos)}</td>
                        <td className="py-2 pr-3 text-right text-muted-foreground">
                          {r.costo_usd != null && <span className="block text-foreground">{usd(r.costo_usd)}</span>}
                          {pesos(r.costo)}
                        </td>
                        <td className="py-2 pr-3 text-right text-club-dorado font-semibold">{pesos(r.gramos * r.costo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
          {configAguinaldo && <AguinaldoModal config={o.aguinaldoConfig} onClose={() => { setConfigAguinaldo(false); router.refresh(); }} />}
        </>
      )}
    </motion.div>
  );
}

// Configuración del aguinaldo: cómo se reserva y, por persona, si cobra y cuánto este semestre
function AguinaldoModal({ config, onClose }: { config: Objetivos['aguinaldoConfig']; onClose: () => void }) {
  const [reserva, setReserva] = useState(config.reserva);
  const [filas, setFilas] = useState(config.personas.map(p => ({ ...p, texto: p.ajuste != null ? String(p.ajuste) : '' })));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cambiar = (id: string, c: Partial<(typeof filas)[number]>) => setFilas(f => f.map(x => x.id === id ? { ...x, ...c } : x));

  const guardar = async () => {
    setPending(true); setError(null);
    if (reserva !== config.reserva) {
      const r = await guardarReservaAguinaldo(reserva);
      if (!r.ok) { setError(r.error); setPending(false); return; }
    }
    for (const f of filas) {
      const original = config.personas.find(p => p.id === f.id)!;
      const monto = f.texto.trim() === '' ? null : Number(f.texto);
      if (monto != null && !(isFinite(monto) && monto >= 0)) { setError(`Importe inválido para ${f.nombre}`); setPending(false); return; }
      if (f.cobra === original.cobra && monto === original.ajuste) continue;
      const r = await guardarAguinaldoPersona(f.id, config.periodo, f.cobra, monto);
      if (!r.ok) { setError(r.error); setPending(false); return; }
    }
    setPending(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <motion.div initial={{ opacity: 0, scale: 0.95, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} onClick={e => e.stopPropagation()}
        className="glass-card w-full max-w-lg p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="font-avigea text-xl text-foreground flex items-center gap-2"><Settings2 className="w-5 h-5 text-club-dorado" /> Aguinaldo</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground"><X className="w-5 h-5" /></button>
        </div>

        <div className="space-y-2">
          <p className="text-sm text-foreground/70 font-medium">Cómo se reserva en Objetivos</p>
          {(Object.keys(RESERVA) as ReservaAguinaldo[]).map(k => (
            <label key={k} className={cn('flex items-start gap-3 px-3 py-2 rounded-xl border cursor-pointer', reserva === k ? 'border-club-dorado/60 bg-club-dorado/10' : 'border-white/10 hover:border-white/25')}>
              <input type="radio" name="reserva" checked={reserva === k} onChange={() => setReserva(k)} className="mt-1" />
              <span><span className="text-sm text-foreground block">{RESERVA[k].label}</span><span className="text-xs text-muted-foreground">{RESERVA[k].nota}</span></span>
            </label>
          ))}
        </div>

        <div className="space-y-2">
          <p className="text-sm text-foreground/70 font-medium">{etiquetaPeriodo('aguinaldo', config.periodo)} por persona</p>
          <p className="text-[11px] text-muted-foreground">Vacío: 50% del mejor sueldo. Poné 0 si este semestre no se paga o ya se pagó por fuera de la app.</p>
          {filas.length === 0 && <p className="text-xs text-muted-foreground py-2">No hay empleados activos.</p>}
          {filas.map(f => (
            <div key={f.id} className="flex items-center gap-3 py-2 border-t border-white/5">
              <div className="flex-1 min-w-0">
                <p className={cn('text-sm', f.cobra ? 'text-foreground' : 'text-muted-foreground line-through')}>{f.nombre}</p>
                <p className="text-[11px] text-muted-foreground">Sugerido {pesos(f.sugerido)}{f.pagado > 0 && <> · ya pagado {pesos(f.pagado)}</>}</p>
              </div>
              <input type="number" min="0" step="0.01" value={f.texto} disabled={!f.cobra} placeholder={String(f.sugerido)}
                onChange={e => cambiar(f.id, { texto: e.target.value })} className="input-club w-32 text-right disabled:opacity-40" />
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0 cursor-pointer">
                <input type="checkbox" checked={f.cobra} onChange={e => cambiar(f.id, { cobra: e.target.checked })} /> Cobra
              </label>
            </div>
          ))}
        </div>

        {error && <p className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-xs">{error}</p>}
        <div className="flex gap-3">
          <button onClick={onClose} className="btn-secondary flex-1 py-2.5">Cancelar</button>
          <button onClick={guardar} disabled={pending} className="btn-primary flex-1 py-2.5 flex items-center justify-center gap-2">
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Guardar'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function Disponible({ titulo, monto, falta, sobra, nota, dolares, grande = false }: { dolares: Objetivos['usd'] | null; titulo: string; monto: number; falta: number; sobra: number; nota?: string; grande?: boolean }) {
  return (
    <motion.div variants={fadeUp} className="glass-card p-5">
      <p className={cn('text-xs mb-1', grande ? 'text-club-dorado uppercase tracking-widest font-semibold' : 'text-muted-foreground')}>{titulo}</p>
      <p className={cn('font-bold', grande ? 'text-club-dorado text-3xl' : 'text-foreground text-xl')}>{pesos(monto)}</p>
      <p className={cn('text-sm font-semibold mt-1', falta > 0 ? 'text-red-400' : 'text-emerald-400')}>{falta > 0 ? `Faltan ${pesos(falta)}` : `Sobran ${pesos(sobra)}`}</p>
      {dolares && (
        <>
          <p className="text-foreground font-bold text-lg mt-2">{usd(dolares.disponible)}</p>
          <p className={cn('text-sm font-semibold', dolares.necesario > dolares.disponible ? 'text-red-400' : 'text-emerald-400')}>
            {dolares.necesario > dolares.disponible ? 'Faltan' : 'Sobran'} {usd(Math.abs(dolares.disponible - dolares.necesario))}
          </p>
        </>
      )}
      {nota && <p className="text-[11px] text-muted-foreground mt-1">{nota}</p>}
    </motion.div>
  );
}

// ahorro: plata a apartar (reponer stock); pago: plata que sale sí o sí
const ETIQUETA = {
  ahorro: { texto: 'Para guardar', clase: 'border-club-dorado/40 text-club-dorado' },
  pago:   { texto: 'A pagar',      clase: 'border-white/15 text-muted-foreground' },
};

function Grupo({ titulo, total, detalle, nota, etiqueta, accion, formato = pesos }: { formato?: (n: number) => string; titulo: string; total: number; detalle: { nombre: string; monto: number }[]; nota?: string; etiqueta?: keyof typeof ETIQUETA; accion?: React.ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <div className="px-5 py-3 flex items-start gap-2">
     <div className="flex-1 min-w-0">
      <button onClick={() => setAbierto(v => !v)} disabled={detalle.length === 0} className="w-full flex items-center gap-3 text-left">
        <span className="flex-1">
          <span className="text-foreground text-sm font-medium flex items-center gap-2">
            {titulo}
            {etiqueta && <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full border font-normal', ETIQUETA[etiqueta].clase)}>{ETIQUETA[etiqueta].texto}</span>}
          </span>
          {nota && <span className="text-muted-foreground text-xs">{nota}</span>}
        </span>
        <span className="text-foreground font-bold tabular-nums">{formato(total)}</span>
        <ChevronDown className={cn('w-4 h-4 text-muted-foreground transition-transform', abierto && 'rotate-180', detalle.length === 0 && 'invisible')} />
      </button>
      {abierto && detalle.map((d, i) => (
        <p key={i} className="flex justify-between text-xs text-muted-foreground pt-1.5 pr-7"><span>{d.nombre}</span><span className="tabular-nums">{formato(d.monto)}</span></p>
      ))}
     </div>
      {accion}
    </div>
  );
}
