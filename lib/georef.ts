// Georef (apis.datos.gob.ar): partido o comuna de un punto. Sin clave.
// null si la API no responde: el socio queda sin ubicar y no se lo frena.
export async function partidoDe(lat: number, lon: number): Promise<{ partido: string; provincia: string; municipio: string | null } | null> {
  try {
    const res = await fetch(`https://apis.datos.gob.ar/georef/api/ubicacion?lat=${lat}&lon=${lon}`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const { ubicacion } = (await res.json()) as { ubicacion?: { departamento?: { nombre: string | null }; municipio?: { nombre: string | null }; provincia?: { nombre: string | null } } };
    const partido = ubicacion?.departamento?.nombre, provincia = ubicacion?.provincia?.nombre;
    return partido && provincia ? { partido, provincia, municipio: ubicacion?.municipio?.nombre ?? null } : null;
  } catch {
    return null;
  }
}
