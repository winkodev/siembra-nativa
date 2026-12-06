'use server';

import { createClient, createServiceClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import { registrarAccion } from '@/lib/audit';
import { partidoDe } from '@/lib/georef';
import type { ActionResponse } from '@/lib/types/database';

// Zonas de entrega: las configura cualquier admin (la RLS también lo exige)
async function verificarAdmin() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from('profiles').select('rol').eq('id', user.id).single();
  return data?.rol === 'admin' ? supabase : null;
}

function refrescar() {
  revalidatePath('/admin/configuracion');
  revalidatePath('/admin/socios');
}

// Crear o editar una zona con sus partidos y franjas
export async function guardarZona(id: string | null, input: { nombre: string; provincias: string[]; partidos: string[]; franjas: string[] }): Promise<ActionResponse<{ id: string }>> {
  const supabase = await verificarAdmin();
  if (!supabase) return { ok: false, error: 'No autorizado' };
  const nombre = input.nombre.trim();
  if (!nombre) return { ok: false, error: 'Poné un nombre a la zona' };
  if (input.provincias.length === 0 && input.partidos.length === 0) return { ok: false, error: 'Elegí al menos un partido o CABA' };

  const datos = { nombre, provincias: input.provincias, partidos: input.partidos };
  const { data, error } = id
    ? await supabase.from('zonas').update(datos).eq('id', id).select('id').single()
    : await supabase.from('zonas').insert(datos).select('id').single();
  if (error || !data) return { ok: false, error: error?.code === '23505' ? 'Ya hay una zona con ese nombre' : 'Error al guardar. ¿Se ejecutó zonas-entrega.sql?' };

  await supabase.from('zona_franjas').delete().eq('zona_id', data.id);
  if (input.franjas.length > 0) {
    const { error: errF } = await supabase.from('zona_franjas').insert(input.franjas.map(franja_id => ({ zona_id: data.id, franja_id })));
    if (errF) return { ok: false, error: 'La zona se guardó pero no sus franjas' };
  }
  await registrarAccion(supabase, id ? 'editar_zona' : 'crear_zona', 'configuracion', { nombre, franjas: input.franjas.length });
  refrescar();
  return { ok: true, data: { id: data.id } };
}

export async function eliminarZona(id: string): Promise<ActionResponse> {
  const supabase = await verificarAdmin();
  if (!supabase) return { ok: false, error: 'No autorizado' };
  const { error } = await supabase.from('zonas').delete().eq('id', id);
  if (error) return { ok: false, error: 'Error al eliminar la zona' };
  await registrarAccion(supabase, 'eliminar_zona', 'configuracion', { zona_id: id });
  refrescar();
  return { ok: true, data: undefined };
}

// Busca el partido de los socios con dirección validada que todavía no lo tienen.
// Los nuevos se ubican solos al guardar el perfil; esto es para los que ya estaban.
export async function ubicarSocios(): Promise<ActionResponse<{ ubicados: number; fallidos: number }>> {
  const supabase = await verificarAdmin();
  if (!supabase) return { ok: false, error: 'No autorizado' };
  const service = createServiceClient();
  const { data: socios, error } = await service.from('profiles').select('id, latitud, longitud')
    .not('direccion_validada_at', 'is', null).not('latitud', 'is', null).is('partido', null);
  if (error) return { ok: false, error: 'Error al leer los socios. ¿Se ejecutó zonas-entrega.sql?' };

  let ubicados = 0, fallidos = 0;
  for (const s of socios ?? []) {
    const u = await partidoDe(Number(s.latitud), Number(s.longitud));
    if (!u) { fallidos++; continue; }
    const { error: e } = await service.from('profiles').update({ partido: u.partido }).eq('id', s.id);
    if (e) fallidos++; else ubicados++;
  }
  await registrarAccion(supabase, 'ubicar_socios', 'configuracion', { ubicados, fallidos });
  refrescar();
  return { ok: true, data: { ubicados, fallidos } };
}
