// Ubicación de direcciones. Sin claves ni costo.
// Buscar: Nominatim (OpenStreetMap) y, si no responde, Georef (Estado).
// Partido de un punto: Georef y, si está caído, Nominatim (OpenStreetMap).

const UA = { 'User-Agent': 'SiembraNativaClub/1.0 (club de cannabis medicinal, Argentina)' };

// Una dirección encontrada, igual venga de donde venga
export interface DireccionEncontrada {
  etiqueta: string;      // lo que se muestra en la lista
  direccion: string;     // calle y número
  localidad: string;
  provincia: string;
  codigoPostal: string | null;
  lat: number;
  lon: number;
}

async function json(url: string, ms: number) {
  const res = await fetch(url, { headers: UA, cache: 'no-store', signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

async function buscarNominatim(texto: string): Promise<DireccionEncontrada[]> {
  // Solo Argentina, con preferencia por el AMBA
  const j = await json(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(texto)}&countrycodes=ar&viewbox=-59.2,-34.2,-58.0,-35.0&format=json&addressdetails=1&limit=8`, 6000) as {
    lat: string; lon: string; address: Record<string, string | undefined>;
  }[];
  return j.filter(x => x.address.road).map(x => {
    const a = x.address;
    const direccion = [a.road, a.house_number].filter(Boolean).join(' ');
    const localidad = a.suburb ?? a.city ?? a.town ?? a.village ?? '';
    return {
      etiqueta: [direccion, localidad, a.state].filter(Boolean).join(', '),
      direccion, localidad, provincia: a.state ?? '', codigoPostal: a.postcode ?? null,
      lat: parseFloat(x.lat), lon: parseFloat(x.lon),
    };
  });
}

async function buscarGeoref(texto: string): Promise<DireccionEncontrada[]> {
  const j = await json(`https://apis.datos.gob.ar/georef/api/direcciones?direccion=${encodeURIComponent(texto)}&max=6&campos=estandar`, 4000) as {
    direcciones?: { nomenclatura: string; calle: { nombre: string | null }; altura: { valor: number | null }; localidad_censal: { nombre: string | null }; provincia: { nombre: string | null }; ubicacion: { lat: number | null; lon: number | null } }[];
  };
  return (j.direcciones ?? []).filter(d => d.ubicacion?.lat != null && d.ubicacion?.lon != null).map(d => ({
    etiqueta: d.nomenclatura,
    direccion: [d.calle?.nombre, d.altura?.valor].filter(Boolean).join(' ') || d.nomenclatura,
    localidad: d.localidad_censal?.nombre ?? '', provincia: d.provincia?.nombre ?? '', codigoPostal: null,
    lat: d.ubicacion.lat!, lon: d.ubicacion.lon!,
  }));
}

// Hasta 6 direcciones, sin repetidas. Primero las que tienen número.
export async function buscarDirecciones(texto: string): Promise<DireccionEncontrada[]> {
  let lista: DireccionEncontrada[] = [];
  try { lista = await buscarNominatim(texto); } catch { /* Nominatim no respondió */ }
  if (lista.length === 0) { try { lista = await buscarGeoref(texto); } catch { /* Georef caído */ } }
  const vistos = new Set<string>();
  return lista
    .sort((a, b) => Number(/\d/.test(b.direccion)) - Number(/\d/.test(a.direccion)))
    .filter(d => !vistos.has(d.etiqueta) && vistos.add(d.etiqueta))
    .slice(0, 6);
}

// Partido (o comuna, en CABA) y provincia de un punto. null si ningún servicio responde.
export async function partidoDe(lat: number, lon: number): Promise<{ partido: string; provincia: string; municipio: string | null; codigoPostal: string | null } | null> {
  try {
    const { ubicacion } = await json(`https://apis.datos.gob.ar/georef/api/ubicacion?lat=${lat}&lon=${lon}`, 4000) as { ubicacion?: { departamento?: { nombre: string | null }; municipio?: { nombre: string | null }; provincia?: { nombre: string | null } } };
    const partido = ubicacion?.departamento?.nombre, provincia = ubicacion?.provincia?.nombre;
    if (partido && provincia) return { partido, provincia, municipio: ubicacion?.municipio?.nombre ?? null, codigoPostal: null };
  } catch { /* Georef caído: se usa OpenStreetMap */ }
  try {
    const { address: a } = await json(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&addressdetails=1`, 6000) as { address?: Record<string, string> };
    if (!a || a.country_code !== 'ar' || !a.state) return null;
    // "Partido de San Isidro" → "San Isidro"; en CABA viene la comuna
    const partido = (a.state_district ?? a.county ?? '').replace(/^Partido de /i, '').trim();
    if (!partido) return null;
    return { partido, provincia: a.state, municipio: a.suburb ?? a.town ?? a.city ?? null, codigoPostal: a.postcode ?? null };
  } catch {
    return null;
  }
}
