'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, MapPin, Search, X } from 'lucide-react';
import { validarDireccionSocio, validarDireccionPorPunto, type DireccionValidada } from '@/app/actions/socios';
import type { Profile } from '@/lib/types/database';

// Respuesta de Georef (apis.datos.gob.ar) para /direcciones
interface DireccionGeoref {
  nomenclatura: string;
  calle: { nombre: string | null };
  altura: { valor: number | null };
  localidad_censal: { nombre: string | null };
  provincia: { nombre: string | null };
  ubicacion: { lat: number | null; lon: number | null };
}

// El admin busca la dirección del socio en Georef y la deja validada.
// Piso e indicaciones no se tocan.
export function ValidarDireccionModal({ socio, onClose, onValidada }: {
  socio: Profile; onClose: () => void; onValidada: (d: Partial<Profile>) => void;
}) {
  const [query, setQuery] = useState([socio.direccion, socio.localidad].filter(Boolean).join(', '));
  const [opciones, setOpciones] = useState<DireccionGeoref[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Plan B: punto marcado en Google Maps
  const [punto, setPunto] = useState('');
  const buscarEnMaps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([socio.direccion, socio.localidad, socio.provincia ?? 'Buenos Aires', 'Argentina'].filter(Boolean).join(', '))}`;
  const guardarPunto = async () => {
    setGuardando('punto'); setError(null);
    const r = await validarDireccionPorPunto(socio.id, punto);
    setGuardando(null);
    if (!r.ok) { setError(r.error); return; }
    onValidada(r.data);
    onClose();
  };

  // Búsqueda con espera: arranca cuando se deja de tipear
  useEffect(() => {
    const texto = query.trim();
    if (texto.length < 5) { setOpciones([]); return; }
    const id = setTimeout(async () => {
      setBuscando(true);
      try {
        const res = await fetch(`https://apis.datos.gob.ar/georef/api/direcciones?direccion=${encodeURIComponent(texto)}&max=8&campos=estandar`);
        setOpciones(((await res.json()).direcciones ?? []) as DireccionGeoref[]);
      } catch {
        setOpciones([]);
      } finally {
        setBuscando(false);
      }
    }, 450);
    return () => clearTimeout(id);
  }, [query]);

  const elegir = async (d: DireccionGeoref) => {
    if (d.ubicacion?.lat == null || d.ubicacion?.lon == null) { setError('Esa opción no tiene coordenadas: elegí otra'); return; }
    const datos: DireccionValidada = {
      direccion: [d.calle?.nombre, d.altura?.valor].filter(Boolean).join(' ') || d.nomenclatura,
      localidad: d.localidad_censal?.nombre ?? '',
      provincia: d.provincia?.nombre ?? '',
      normalizada: d.nomenclatura,
      lat: d.ubicacion.lat, lon: d.ubicacion.lon,
    };
    setGuardando(d.nomenclatura); setError(null);
    const r = await validarDireccionSocio(socio.id, datos);
    setGuardando(null);
    if (!r.ok) { setError(r.error); return; }
    onValidada(r.data);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()} className="glass-card w-full max-w-lg p-6 space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="font-avigea text-xl text-foreground flex items-center gap-2"><MapPin className="w-5 h-5 text-club-dorado" /> Validar dirección</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-xs text-muted-foreground">
          {socio.nombre}{socio.direccion ? ` cargó: ${[socio.direccion, socio.piso_depto, socio.localidad].filter(Boolean).join(', ')}` : ' no cargó dirección'}.
          Buscala y elegí la opción correcta. El piso y las indicaciones quedan como están.
        </p>
        <div className="relative">
          <input value={query} onChange={e => setQuery(e.target.value)} autoFocus className="input-club w-full pr-10" placeholder="Calle y número, localidad" />
          <span className="absolute right-3 top-1/2 -translate-y-1/2">
            {buscando ? <Loader2 className="w-4 h-4 animate-spin text-club-dorado" /> : <Search className="w-4 h-4 text-muted-foreground" />}
          </span>
        </div>
        <div className="divide-y divide-club-verde-claro/15 rounded-xl border border-club-verde-claro/30 overflow-hidden">
          {opciones.length === 0
            ? <p className="px-4 py-3 text-xs text-muted-foreground">{query.trim().length < 5 ? 'Escribí al menos 5 letras.' : buscando ? 'Buscando…' : 'Sin resultados. Probá con calle, número y localidad.'}</p>
            : opciones.map(d => (
              <button key={d.nomenclatura} onClick={() => elegir(d)} disabled={Boolean(guardando)}
                className="w-full text-left px-4 py-2.5 text-sm text-foreground hover:bg-club-verde-claro/25 transition-colors flex items-center gap-2 disabled:opacity-50">
                {guardando === d.nomenclatura && <Loader2 className="w-3.5 h-3.5 animate-spin text-club-dorado shrink-0" />}
                {d.nomenclatura}
              </button>
            ))}
        </div>
        {/* ¿No aparece? Se marca en Google Maps y se pega el punto */}
        <div className="rounded-xl border border-club-verde-claro/30 p-3 space-y-2">
          <p className="text-xs text-foreground font-semibold">¿No aparece?</p>
          <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-0.5">
            <li>Abrila en Google Maps y ubicá la casa.</li>
            <li>Clic derecho sobre el lugar y tocá las coordenadas para copiarlas, o copiá el link de compartir.</li>
            <li>Pegalo acá abajo.</li>
          </ol>
          <a href={buscarEnMaps} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-club-dorado text-xs font-semibold hover:text-club-dorado/70">
            <ExternalLink className="w-3 h-3" /> Buscar en Google Maps
          </a>
          <div className="flex gap-2">
            <input value={punto} onChange={e => setPunto(e.target.value)} className="input-club flex-1 text-sm" placeholder="-34.6037, -58.3816 o link de Google Maps" />
            <button onClick={guardarPunto} disabled={!punto.trim() || Boolean(guardando)}
              className="px-3 rounded-lg bg-club-dorado text-club-verde text-xs font-bold disabled:opacity-40 flex items-center gap-1.5">
              {guardando === 'punto' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Validar
            </button>
          </div>
          <p className="text-[11px] text-muted-foreground">Queda la dirección que escribió el socio; se agregan el punto, la zona y el código postal.</p>
        </div>

        {error && <p className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-xs">{error}</p>}
      </div>
    </div>
  );
}
