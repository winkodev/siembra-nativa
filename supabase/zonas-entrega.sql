-- ============================================================
-- SIEMBRA NATIVA CLUB - Zonas de entrega
-- Ejecutar COMPLETO en: Supabase Dashboard → SQL Editor (se puede repetir)
-- Requiere: franjas-por-socio.sql
--
-- Cada zona es un conjunto de partidos (o CABA) con sus franjas de entrega.
-- La zona del socio sale del partido de su dirección validada (Georef).
-- Qué franjas puede elegir un socio:
--   1) Si tiene franjas marcadas a mano en su ficha: esas.
--   2) Si su dirección validada cae en una zona: las de la zona.
--   3) Si la dirección está validada pero fuera de toda zona: ninguna.
--   4) Si no validó la dirección, o todavía no se sabe su partido: todas.
-- Los pedidos manuales del admin no se frenan.
-- ============================================================

-- Partido (o comuna, en CABA) de la dirección validada
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS partido TEXT;

CREATE TABLE IF NOT EXISTS zonas (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  nombre     TEXT NOT NULL UNIQUE,
  -- Provincias completas (ej: 'Ciudad Autónoma de Buenos Aires') y partidos sueltos
  provincias TEXT[] NOT NULL DEFAULT '{}',
  partidos   TEXT[] NOT NULL DEFAULT '{}',
  orden      INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zona_franjas (
  zona_id   UUID NOT NULL REFERENCES zonas(id) ON DELETE CASCADE,
  franja_id UUID NOT NULL REFERENCES franjas_horarias(id) ON DELETE CASCADE,
  PRIMARY KEY (zona_id, franja_id)
);

ALTER TABLE zonas        ENABLE ROW LEVEL SECURITY;
ALTER TABLE zona_franjas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "zonas_lectura" ON zonas;
CREATE POLICY "zonas_lectura" ON zonas FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "zonas_admin" ON zonas;
CREATE POLICY "zonas_admin" ON zonas FOR ALL USING (get_my_role() = 'admin');
DROP POLICY IF EXISTS "zona_franjas_lectura" ON zona_franjas;
CREATE POLICY "zona_franjas_lectura" ON zona_franjas FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "zona_franjas_admin" ON zona_franjas;
CREATE POLICY "zona_franjas_admin" ON zona_franjas FOR ALL USING (get_my_role() = 'admin');

-- Zona del socio (NULL = sin dirección validada o fuera de toda zona)
CREATE OR REPLACE FUNCTION zona_de_socio(p_socio UUID)
RETURNS UUID AS $$
  SELECT z.id
  FROM profiles p JOIN zonas z
    ON p.provincia = ANY (z.provincias) OR lower(p.partido) = ANY (SELECT lower(x) FROM unnest(z.partidos) x)
  WHERE p.id = p_socio AND p.direccion_validada_at IS NOT NULL
  ORDER BY z.orden, z.nombre
  LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Franjas que puede elegir el socio. NULL = todas.
CREATE OR REPLACE FUNCTION franjas_permitidas(p_socio UUID)
RETURNS UUID[] AS $$
DECLARE
  v_zona UUID;
BEGIN
  IF EXISTS (SELECT 1 FROM socio_franjas WHERE socio_id = p_socio) THEN
    RETURN ARRAY(SELECT franja_id FROM socio_franjas WHERE socio_id = p_socio);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_socio AND direccion_validada_at IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  v_zona := zona_de_socio(p_socio);
  IF v_zona IS NULL THEN
    -- Sin partido todavía (no se pudo ubicar): no se lo frena
    IF EXISTS (SELECT 1 FROM profiles WHERE id = p_socio AND partido IS NULL) THEN RETURN NULL; END IF;
    RETURN '{}'::UUID[];
  END IF;
  RETURN ARRAY(SELECT franja_id FROM zona_franjas WHERE zona_id = v_zona);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- Para la pantalla del socio: sus franjas y su zona
CREATE OR REPLACE FUNCTION mis_franjas()
RETURNS JSONB AS $$
  SELECT jsonb_build_object(
    'franjas', to_jsonb(franjas_permitidas(auth.uid())),
    'zona', (SELECT nombre FROM zonas WHERE id = zona_de_socio(auth.uid())));
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION mis_franjas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION mis_franjas() TO authenticated;
REVOKE ALL ON FUNCTION franjas_permitidas(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION zona_de_socio(UUID) FROM PUBLIC, anon, authenticated;

-- Al crear el pedido: el horario tiene que ser de una franja permitida.
-- crear_pedido guarda el horario como texto ("Sábado 06/12 · 10:00–13:00 hs"):
-- se reconoce la franja por el día de la semana y el rango horario.
CREATE OR REPLACE FUNCTION pedidos_franja_habilitada()
RETURNS TRIGGER AS $$
DECLARE
  v_permitidas UUID[];
BEGIN
  IF NEW.entrega_fecha IS NULL OR COALESCE(NEW.manual, FALSE) THEN RETURN NEW; END IF;
  v_permitidas := franjas_permitidas(NEW.socio_id);
  IF v_permitidas IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM franjas_horarias f
    WHERE f.id = ANY (v_permitidas)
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

-- ------------------------------------------------------------
-- Zonas iniciales (solo si no existen). Franjas según el día:
-- CABA y Oeste martes y jueves; Norte sábados.
-- ------------------------------------------------------------
INSERT INTO zonas (nombre, provincias, partidos, orden) VALUES
  ('CABA', '{"Ciudad Autónoma de Buenos Aires"}', '{}', 1),
  ('Zona Norte', '{}', '{"Vicente López","San Isidro","San Fernando","Tigre","Escobar","Pilar","General San Martín","Malvinas Argentinas","José C. Paz","San Miguel"}', 2),
  ('Zona Oeste', '{}', '{"Tres de Febrero","Morón","Hurlingham","Ituzaingó","La Matanza","Merlo","Moreno","Marcos Paz","General Rodríguez"}', 3)
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO zona_franjas (zona_id, franja_id)
SELECT z.id, f.id FROM zonas z JOIN franjas_horarias f ON f.activa
WHERE NOT EXISTS (SELECT 1 FROM zona_franjas zf WHERE zf.zona_id = z.id)
  AND ((z.nombre IN ('CABA', 'Zona Oeste') AND f.dias_semana && '{2,4}')
    OR (z.nombre = 'Zona Norte' AND f.dias_semana && '{6}'))
ON CONFLICT DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- Verificación: zonas con sus franjas
-- ============================================================
SELECT z.nombre, COUNT(zf.franja_id) AS franjas
FROM zonas z LEFT JOIN zona_franjas zf ON zf.zona_id = z.id
GROUP BY z.nombre, z.orden ORDER BY z.orden;
