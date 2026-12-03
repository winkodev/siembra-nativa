-- ============================================================
-- SIEMBRA NATIVA CLUB - Tienda habilitada automáticamente
-- Ejecutar COMPLETO en: Supabase Dashboard → SQL Editor (se puede repetir)
--
-- Un socio activo puede comprar cuando tiene el perfil completo
-- (DNI, teléfono y dirección validada en el mapa) y aceptó los términos.
-- Quien ya hizo pedidos sigue comprando con su dirección sin validar
-- (la app le pide que la valide).
-- El REPROCANN ya no habilita ni bloquea la tienda: se le pide que lo cargue.
-- La base mantiene compra_habilitada al día en cada cambio del perfil;
-- crear_pedido ya la exige, así que no cambia.
--
-- ATENCIÓN: recalcula la tienda de todos los socios. Los que nunca pidieron
-- y no tienen la dirección validada no pueden comprar hasta validarla.
-- La consulta del final muestra cuántos quedan de cada lado.
-- ============================================================

-- Indicaciones para la entrega: texto libre del socio (timbre, horarios, referencias)
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS indicaciones_entrega TEXT;

CREATE OR REPLACE FUNCTION tienda_socio_habilitada(p profiles)
RETURNS BOOLEAN AS $$
  SELECT p.estado = 'activo'
     AND btrim(COALESCE(p.dni, '')) <> ''
     AND btrim(COALESCE(p.telefono, '')) <> ''
     AND (
       (p.direccion_validada_at IS NOT NULL AND p.latitud IS NOT NULL AND p.longitud IS NOT NULL)
       -- Ya pidió: sigue con la dirección que tenía
       OR (btrim(COALESCE(p.direccion, '')) <> '' AND EXISTS (
             SELECT 1 FROM pedidos pe WHERE pe.socio_id = p.id AND pe.estado <> 'cancelado' AND NOT COALESCE(pe.manual, FALSE)))
     )
     AND p.terminos_aceptados_at IS NOT NULL;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Corre después de profiles_proteger_campos (orden alfabético), así el socio
-- puede completar su perfil y la base le habilita la tienda.
CREATE OR REPLACE FUNCTION profiles_tienda_auto()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.rol = 'socio' THEN
    NEW.compra_habilitada := tienda_socio_habilitada(NEW);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS profiles_tienda_auto ON profiles;
CREATE TRIGGER profiles_tienda_auto
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION profiles_tienda_auto();

-- Recalcular a todos los socios ahora
UPDATE profiles p SET compra_habilitada = tienda_socio_habilitada(p)
WHERE p.rol = 'socio' AND p.compra_habilitada IS DISTINCT FROM tienda_socio_habilitada(p);

-- ============================================================
-- Verificación
-- ============================================================
SELECT COUNT(*) FILTER (WHERE compra_habilitada) AS pueden_comprar,
       COUNT(*) FILTER (WHERE compra_habilitada AND direccion_validada_at IS NULL) AS compran_sin_validar,
       COUNT(*) FILTER (WHERE NOT compra_habilitada) AS les_falta_algo
FROM profiles WHERE rol = 'socio' AND estado = 'activo';
