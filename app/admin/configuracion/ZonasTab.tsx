'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LocateFixed, Map, Pencil, Plus, Trash2, X } from 'lucide-react';
import { cn, formatFranja } from '@/lib/utils';
import { guardarZona, eliminarZona, ubicarSocios } from '@/app/actions/zonas';
import type { FranjaHoraria, Zona } from '@/lib/types/database';

export type ZonaConFranjas = Zona & { franjas: string[] };

const CABA = 'Ciudad Autónoma de Buenos Aires';
// Partidos del conurbano, escritos como los devuelve Georef
const PARTIDOS = [
  'Almirante Brown', 'Avellaneda', 'Berazategui', 'Cañuelas', 'Escobar', 'Esteban Echeverría', 'Ezeiza',
  'Florencio Varela', 'General Rodríguez', 'General San Martín', 'Hurlingham', 'Ituzaingó', 'José C. Paz',
  'La Matanza', 'Lanús', 'Lomas de Zamora', 'Malvinas Argentinas', 'Marcos Paz', 'Merlo', 'Moreno', 'Morón',
  'Pilar', 'Presidente Perón', 'Quilmes', 'San Fernando', 'San Isidro', 'San Miguel', 'San Vicente', 'Tigre',
  'Tres de Febrero', 'Vicente López',
];

type Borrador = { id: string | null; nombre: string; caba: boolean; partidos: string[]; franjas: string[] };

// Zonas de entrega: qué partidos abarca cada una y qué franjas puede elegir quien vive ahí
export function ZonasTab({ zonas, franjas, sinUbicar }: { zonas: ZonaConFranjas[]; franjas: FranjaHoraria[]; sinUbicar: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const activas = franjas.filter(f => f.activa);
  const usadas = new Set(zonas.flatMap(z => z.partidos));

  const guardar = () => startTransition(async () => {
    if (!borrador) return;
    const r = await guardarZona(borrador.id, { nombre: borrador.nombre, provincias: borrador.caba ? [CABA] : [], partidos: borrador.partidos, franjas: borrador.franjas });
    if (!r.ok) { setError(r.error); return; }
    setBorrador(null); setError(null); router.refresh();
  });
  const ubicar = () => startTransition(async () => {
    const r = await ubicarSocios();
    setAviso(r.ok ? `Ubicados: ${r.data.ubicados}${r.data.fallidos ? ` · sin respuesta: ${r.data.fallidos} (probá de nuevo)` : ''}` : r.error);
    router.refresh();
  });
  const alternar = (lista: string[], v: string) => lista.includes(v) ? lista.filter(x => x !== v) : [...lista, v];

  return (
    <div className="space-y-4">
      <div className="glass-card p-4 text-sm text-muted-foreground space-y-1">
        <p>Cada socio con la dirección validada cae en la zona de su partido y solo puede elegir las franjas de esa zona.</p>
        <p>Si en su ficha le marcás franjas a mano, mandan esas. Si la dirección no está validada, puede elegir todas. Si está fuera de toda zona, no puede elegir ninguna.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => { setError(null); setBorrador({ id: null, nombre: '', caba: false, partidos: [], franjas: [] }); }} className="btn-primary text-sm px-4 py-2.5 flex items-center gap-2">
          <Plus className="w-4 h-4" /> Nueva zona
        </button>
        {sinUbicar > 0 && (
          <button onClick={ubicar} disabled={pending} className="btn-secondary text-sm px-4 py-2.5 flex items-center gap-2">
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : <LocateFixed className="w-4 h-4" />} Ubicar {sinUbicar} socio{sinUbicar === 1 ? '' : 's'} sin zona calculada
          </button>
        )}
        {aviso && <span className="text-xs text-muted-foreground">{aviso}</span>}
      </div>

      {zonas.length === 0 && <div className="glass-card p-10 text-center text-muted-foreground text-sm">Todavía no hay zonas. Sin zonas, todos pueden elegir cualquier franja.</div>}

      <div className="grid gap-3 md:grid-cols-2">
        {zonas.map(z => (
          <div key={z.id} className="glass-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-avigea text-lg text-foreground flex items-center gap-2"><Map className="w-4 h-4 text-club-dorado" /> {z.nombre}</h3>
              <div className="flex gap-1">
                <button title="Editar" onClick={() => { setError(null); setBorrador({ id: z.id, nombre: z.nombre, caba: z.provincias.includes(CABA), partidos: z.partidos, franjas: z.franjas }); }}
                  className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground"><Pencil className="w-4 h-4" /></button>
                <button title="Eliminar" disabled={pending} onClick={() => startTransition(async () => { const r = await eliminarZona(z.id); if (!r.ok) setError(r.error); router.refresh(); })}
                  className="p-1.5 rounded-lg text-red-400/60 hover:text-red-400"><Trash2 className="w-4 h-4" /></button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{[...(z.provincias.includes(CABA) ? ['CABA'] : []), ...z.partidos].join(' · ') || 'Sin partidos'}</p>
            <div className="flex flex-wrap gap-1.5">
              {z.franjas.length === 0
                ? <span className="text-xs text-red-300">Sin franjas: quien viva acá no puede pedir</span>
                : activas.filter(f => z.franjas.includes(f.id)).map(f => (
                  <span key={f.id} className="text-[11px] px-2 py-0.5 rounded-full border border-club-dorado/30 text-club-dorado">{formatFranja(f)}</span>
                ))}
            </div>
          </div>
        ))}
      </div>
      {error && !borrador && <p className="text-sm text-red-400">{error}</p>}

      {borrador && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setBorrador(null)}>
          <div onClick={e => e.stopPropagation()} className="glass-card w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-avigea text-xl text-foreground">{borrador.id ? 'Editar zona' : 'Nueva zona'}</h2>
              <button onClick={() => setBorrador(null)} className="text-muted-foreground hover:text-foreground"><X className="w-5 h-5" /></button>
            </div>
            <input value={borrador.nombre} onChange={e => setBorrador({ ...borrador, nombre: e.target.value })} className="input-club w-full" placeholder="Nombre, ej: Zona Norte" />

            <div className="space-y-2">
              <p className="text-sm text-foreground/80 font-medium">Abarca</p>
              <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                <input type="checkbox" checked={borrador.caba} onChange={e => setBorrador({ ...borrador, caba: e.target.checked })} /> CABA completa
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1">
                {PARTIDOS.map(p => {
                  const enOtra = usadas.has(p) && !zonas.find(z => z.id === borrador.id)?.partidos.includes(p);
                  return (
                    <label key={p} className={cn('flex items-center gap-2 text-xs cursor-pointer', enOtra ? 'text-muted-foreground/60' : 'text-foreground')} title={enOtra ? 'Ya está en otra zona' : undefined}>
                      <input type="checkbox" checked={borrador.partidos.includes(p)} onChange={() => setBorrador({ ...borrador, partidos: alternar(borrador.partidos, p) })} /> {p}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm text-foreground/80 font-medium">Franjas habilitadas</p>
              {activas.length === 0 && <p className="text-xs text-muted-foreground">No hay franjas activas. Crealas en Horarios.</p>}
              {activas.map(f => (
                <label key={f.id} className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                  <input type="checkbox" checked={borrador.franjas.includes(f.id)} onChange={() => setBorrador({ ...borrador, franjas: alternar(borrador.franjas, f.id) })} /> {formatFranja(f)}
                </label>
              ))}
            </div>

            {error && <p className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-xs">{error}</p>}
            <div className="flex gap-3">
              <button onClick={() => setBorrador(null)} className="btn-secondary flex-1 py-2.5">Cancelar</button>
              <button onClick={guardar} disabled={pending} className="btn-primary flex-1 py-2.5 flex items-center justify-center gap-2">
                {pending && <Loader2 className="w-4 h-4 animate-spin" />} Guardar zona
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
