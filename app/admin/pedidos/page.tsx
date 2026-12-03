import { createClient, getProfile } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { AdminPedidosClient } from './AdminPedidosClient';
import type { PedidoConItems } from '@/lib/types/database';

export const metadata = { title: 'Gestión de pedidos' };

export default async function AdminPedidosPage({ searchParams }: {
  searchParams?: { filtro?: string };
}) {
  const profile = await getProfile();
  if (!profile || profile.rol !== 'admin') redirect('/socio/dashboard');

  const supabase = createClient();

  const [{ data: pedidos }, { data: geneticas }, { data: franjas }, { data: bloqueos }] = await Promise.all([supabase
    .from('pedidos')
    .select(`
      *,
      pedido_items (
        *,
        geneticas ( nombre, tipo ),
        productos ( nombre, categoria )
      ),
      profiles!socio_id ( nombre, dni, telefono, direccion, piso_depto, indicaciones_entrega, localidad, provincia, codigo_postal, latitud, longitud ),
      armado:profiles!armado_por ( nombre ),
      comprobante_ok:profiles!comprobante_ok_por ( nombre )
    `)
    .order('created_at', { ascending: false }),
    // Genéticas con stock disponible (neto de reservas) para cargar pedidos manuales
    supabase.from('stock_publico').select('genetica_id, nombre, tipo, stock_total_gramos, precio_gramo').gt('stock_total_gramos', 0).order('nombre'),
    // Franjas activas para reprogramar entregas
    supabase.from('franjas_horarias').select('*').eq('activa', true).order('created_at'),
    // Días o franjas sin entregas: no se ofrecen al reprogramar
    supabase.from('fechas_bloqueadas').select('fecha, franja_id').gte('fecha', new Date().toISOString().slice(0, 10)),
  ]);

  return <AdminPedidosClient pedidos={(pedidos as any[]) ?? []} filtroInicial={searchParams?.filtro} superadmin={Boolean(profile.superadmin)} geneticas={(geneticas as any[]) ?? []} franjas={(franjas as any[]) ?? []} bloqueos={(bloqueos as any[]) ?? []} />;
}
