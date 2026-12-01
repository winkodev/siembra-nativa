-- ============================================================
-- SIEMBRA NATIVA CLUB - Franjas de entrega habilitadas por socio
-- Ejecutar en: Supabase Dashboard → SQL Editor (se puede repetir)
-- Requiere: franjas-dias.sql
--
-- Un socio sin franjas asignadas puede elegir cualquiera (como hasta hoy).
-- Si tiene alguna asignada, solo puede pedir en esas (por su zona).
-- Lo valida la base al crear el pedido; los pedidos manuales del admin no se frenan.
-- ============================================================

CREATE TABLE IF NOT EXISTS socio_franjas (
  socio_id  UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  franja_id UUID NOT NULL REFERENCES franjas_horarias(id) ON DELETE CASCADE,
  PRIMARY KEY (socio_id, franja_id)
);

ALTER TABLE socio_franjas ENABLE ROW LEVEL SECURITY;

-- El socio ve las suyas; el admin ve y asigna todas
DROP POLICY IF EXISTS "socio_franjas_propias" ON socio_franjas;
CREATE POLICY "socio_franjas_propias" ON socio_franjas FOR SELECT USING (socio_id = auth.uid());
DROP POLICY IF EXISTS "socio_franjas_admin" ON socio_franjas;
CREATE POLICY "socio_franjas_admin" ON socio_franjas FOR ALL USING (get_my_role() = 'admin');

-- Al crear el pedido: el horario elegido tiene que ser de una franja habilitada.
-- crear_pedido guarda el horario como texto ("Sábado 06/12 · 10:00–13:00 hs"):
-- se reconoce la franja por el día de la semana y el rango horario.
CREATE OR REPLACE FUNCTION pedidos_franja_habilitada()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.entrega_fecha IS NOT NULL AND NOT COALESCE(NEW.manual, FALSE)
     AND EXISTS (SELECT 1 FROM socio_franjas WHERE socio_id = NEW.socio_id)
     AND NOT EXISTS (
       SELECT 1 FROM socio_franjas sf JOIN franjas_horarias f ON f.id = sf.franja_id
       WHERE sf.socio_id = NEW.socio_id
         AND EXTRACT(DOW FROM NEW.entrega_fecha)::INTEGER = ANY (f.dias_semana)
         AND NEW.entrega_franja LIKE '%' || to_char(f.hora_desde, 'HH24:MI') || '–' || to_char(f.hora_hasta, 'HH24:MI') || ' hs')
  THEN
    RAISE EXCEPTION 'Ese horario de entrega no está habilitado para tu zona. Elegí otro.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_pedidos_franja_habilitada ON pedidos;
CREATE TRIGGER trg_pedidos_franja_habilitada
  BEFORE INSERT ON pedidos
  FOR EACH ROW EXECUTE FUNCTION pedidos_franja_habilitada();

NOTIFY pgrst, 'reload schema';

-- Verificación
SELECT COUNT(DISTINCT socio_id) AS socios_con_franjas FROM socio_franjas;
