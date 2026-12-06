import { createClient, createServiceClient, getProfile } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { AdminSociosClient } from './AdminSociosClient';
import type { Profile, FranjaHoraria } from '@/lib/types/database';

export const metadata = { title: 'Gestión de socios' };

export default async function AdminSociosPage() {
  const profile = await getProfile();
  if (!profile || profile.rol !== 'admin') redirect('/socio/dashboard');

  const supabase = createClient();
  // Todos los perfiles: socios y admins (el client los separa por rol)
  const [{ data: socios }, { data: franjas }, { data: asignadas }, usuarios, { data: pedidos }, { data: zonas }] = await Promise.all([
    supabase.from('profiles').select('*').order('fecha_alta', { ascending: false }),
    supabase.from('franjas_horarias').select('*').eq('activa', true).order('created_at'),
    supabase.from('socio_franjas').select('socio_id, franja_id'),
    // Último ingreso de cada cuenta (solo lo tiene auth: service role)
    createServiceClient().auth.admin.listUsers({ perPage: 1000 }),
    // Pedidos hechos por cada socio (sin cancelados ni manuales)
    supabase.from('pedidos').select('socio_id').neq('estado', 'cancelado').eq('manual', false),
    supabase.from('zonas').select('nombre, provincias, partidos, orden').order('orden').order('nombre'),
  ]);
  // Zona de entrega de cada socio (mismo criterio que zona_de_socio en la base)
  const zonaSocio: Record<string, string> = {};
  for (const s of (socios ?? []) as Profile[]) {
    if (!s.direccion_validada_at) continue;
    const z = (zonas ?? []).find(z => (s.provincia && z.provincias.includes(s.provincia)) || (s.partido && z.partidos.some((p: string) => p.toLowerCase() === s.partido!.toLowerCase())));
    zonaSocio[s.id] = z ? z.nombre : s.partido ? `Fuera de zona (${s.partido})` : 'Sin ubicar';
  }
  const actividad: Record<string, { ultimoIngreso: string | null; pedidos: number }> = {};
  for (const u of usuarios.data?.users ?? []) actividad[u.id] = { ultimoIngreso: u.last_sign_in_at ?? null, pedidos: 0 };
  for (const p of pedidos ?? []) (actividad[p.socio_id] ??= { ultimoIngreso: null, pedidos: 0 }).pedidos++;
  // Franjas habilitadas por socio (sin entrada = todas)
  const franjasSocio: Record<string, string[]> = {};
  for (const a of asignadas ?? []) (franjasSocio[a.socio_id] ??= []).push(a.franja_id);

  return (
    <AdminSociosClient socios={(socios as Profile[]) ?? []} superadmin={Boolean(profile.superadmin)}
      franjas={(franjas as FranjaHoraria[]) ?? []} franjasSocio={franjasSocio} actividad={actividad} zonaSocio={zonaSocio} />
  );
}
