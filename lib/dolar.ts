// Cotización del dólar (oficial y blue) desde dolarapi.com, sin clave.
// Se cachea 15 minutos; si la API falla devuelve null y nada se rompe.
export interface Cotizacion { compra: number; venta: number }
export interface Cotizaciones { oficial: Cotizacion | null; blue: Cotizacion | null; actualizado: string | null }

export async function obtenerCotizaciones(): Promise<Cotizaciones | null> {
  try {
    const res = await fetch('https://dolarapi.com/v1/dolares', { next: { revalidate: 900 }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const lista = (await res.json()) as { casa: string; compra: number; venta: number; fechaActualizacion: string }[];
    const de = (casa: string) => {
      const c = lista.find(x => x.casa === casa);
      return c && c.venta > 0 ? { compra: Number(c.compra), venta: Number(c.venta) } : null;
    };
    const fechas = lista.filter(x => x.casa === 'oficial' || x.casa === 'blue').map(x => x.fechaActualizacion).sort();
    return { oficial: de('oficial'), blue: de('blue'), actualizado: fechas[fechas.length - 1] ?? null };
  } catch {
    return null;
  }
}

// Blue de venta por día (argentinadatos.com, sin clave). Se cachea 6 horas.
// null si la API no responde.
export async function obtenerBlueHistorico(): Promise<Map<string, number> | null> {
  try {
    const res = await fetch('https://api.argentinadatos.com/v1/cotizaciones/dolares/blue', { next: { revalidate: 21600 }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const lista = (await res.json()) as { fecha: string; venta: number }[];
    return new Map(lista.filter(x => x.venta > 0).map(x => [x.fecha, Number(x.venta)]));
  } catch {
    return null;
  }
}

// Blue de una fecha: el de ese día o el último anterior (fines de semana y feriados no cotizan)
export function blueDelDia(historico: Map<string, number>, fecha: string): number | null {
  const d = new Date(`${fecha}T12:00:00Z`);
  for (let i = 0; i < 10; i++) {
    const v = historico.get(d.toISOString().slice(0, 10));
    if (v) return v;
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return null;
}
