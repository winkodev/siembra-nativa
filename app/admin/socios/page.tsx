import { createClient, getProfile } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { AdminSociosClient } from './AdminSociosClient';
import type { Profile, FranjaHoraria } from '@/lib/types/database';

export const metadata = { title: 'Gestión de socios' };

export default async function AdminSociosPage() {
  const profile = await getProfile();
  if (!profile || profile.rol !== 'admin') redirect('/socio/dashboard');

  const supabase = createClient();
  // Todos los perfiles: socios y admins (el client los separa por rol)
  const [{ data: socios }, { data: franjas }, { data: asignadas }] = await Promise.all([
    supabase.from('profiles').select('*').order('fecha_alta', { ascending: false }),
    supabase.from('franjas_horarias').select('*').eq('activa', true).order('created_at'),
    supabase.from('socio_franjas').select('socio_id, franja_id'),
  ]);
  // Franjas habilitadas por socio (sin entrada = todas)
  const franjasSocio: Record<string, string[]> = {};
  for (const a of asignadas ?? []) (franjasSocio[a.socio_id] ??= []).push(a.franja_id);

  return (
    <AdminSociosClient socios={(socios as Profile[]) ?? []} superadmin={Boolean(profile.superadmin)}
      franjas={(franjas as FranjaHoraria[]) ?? []} franjasSocio={franjasSocio} />
  );
}
