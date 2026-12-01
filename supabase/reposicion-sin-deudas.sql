-- ============================================================
-- SIEMBRA NATIVA CLUB - La compra de flores deja de ser una deuda
-- Ejecutar COMPLETO en: Supabase Dashboard → SQL Editor (se puede repetir)
-- Requiere: personal-costos-objetivos.sql
--
-- La plata para reponer se junta en Objetivos según lo que se vende
-- (Reponer stock). El ingreso de stock guarda el costo y el proveedor,
-- pero ya no crea una deuda en Tesorería.
--
-- DESTRUCTIVO: anula las deudas que se crearon automáticamente al
-- ingresar stock, siempre que no tengan pagos. Las que tienen pagos
-- quedan como están y se listan al final.
-- ============================================================

-- 1) Ingreso de stock con costo, sin deuda. Misma firma que antes.
--    El proveedor es opcional y p_vence ya no se usa.
CREATE OR REPLACE FUNCTION ingresar_stock(
  p_genetica_id UUID, p_gramos NUMERIC, p_ubicacion TEXT, p_lote TEXT, p_fecha DATE,
  p_moneda TEXT, p_costo_gramo NUMERIC, p_cotizacion NUMERIC, p_proveedor TEXT, p_vence DATE
)
RETURNS UUID AS $$
DECLARE
  v_stock UUID;
BEGIN
  IF COALESCE(get_my_role()::TEXT, '') <> 'admin' THEN RAISE EXCEPTION 'Solo un admin puede ingresar stock'; END IF;
  IF p_gramos IS NULL OR p_gramos <= 0 THEN RAISE EXCEPTION 'La cantidad tiene que ser mayor a 0'; END IF;
  IF p_moneda IS NULL OR p_moneda NOT IN ('ARS', 'USD') THEN RAISE EXCEPTION 'Moneda inválida'; END IF;
  IF p_costo_gramo IS NULL OR p_costo_gramo <= 0 THEN RAISE EXCEPTION 'Indicá el costo por gramo'; END IF;
  IF p_moneda = 'USD' AND (p_cotizacion IS NULL OR p_cotizacion <= 0) THEN RAISE EXCEPTION 'Indicá la cotización del dólar'; END IF;
  IF NOT EXISTS (SELECT 1 FROM geneticas WHERE id = p_genetica_id) THEN RAISE EXCEPTION 'La genética no existe'; END IF;

  INSERT INTO stock (genetica_id, cantidad_gramos, ubicacion, lote, fecha_ingreso,
                     costo_moneda, costo_gramo, costo_cotizacion, costo_gramo_ars, proveedor)
  VALUES (p_genetica_id, p_gramos, p_ubicacion, p_lote, p_fecha,
          p_moneda, p_costo_gramo, CASE WHEN p_moneda = 'USD' THEN p_cotizacion END,
          p_costo_gramo * CASE WHEN p_moneda = 'USD' THEN p_cotizacion ELSE 1 END,
          NULLIF(btrim(COALESCE(p_proveedor, '')), ''))
  RETURNING id INTO v_stock;
  RETURN v_stock;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 2) Deudas creadas por ingresos de stock: se anulan si no tienen pagos
WITH sin_pagos AS (
  SELECT st.id AS stock_id, st.deuda_id
  FROM stock st
  WHERE st.deuda_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM tes_movimientos m WHERE m.deuda_id = st.deuda_id)
), anuladas AS (
  UPDATE tes_deudas d SET anulada = TRUE
  FROM sin_pagos s WHERE d.id = s.deuda_id
  RETURNING d.id
)
UPDATE stock SET deuda_id = NULL WHERE deuda_id IN (SELECT id FROM anuladas);

-- 3) Categoría para registrar el pago de la compra como gasto
INSERT INTO tes_categorias (nombre, tipo) VALUES ('Compra de flores', 'egreso')
ON CONFLICT (nombre, tipo) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- ============================================================
-- Verificación: compras que siguen como deuda porque ya tenían pagos
-- (vacío = todas pasaron a reposición)
-- ============================================================
SELECT d.acreedor, d.moneda, d.monto, d.nota
FROM stock st JOIN tes_deudas d ON d.id = st.deuda_id
WHERE NOT d.anulada;
