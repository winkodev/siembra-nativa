-- ============================================================
-- SIEMBRA NATIVA CLUB - Configuración del aguinaldo
-- Ejecutar COMPLETO en: Supabase Dashboard → SQL Editor (se puede repetir)
-- Requiere: personal-costos-objetivos.sql
--
-- 1) Por persona: si cobra aguinaldo o no.
-- 2) Por persona y semestre: importe a mano (0 = este semestre no se paga
--    o ya se pagó por fuera de la app).
-- 3) General: cómo se reserva en Objetivos.
-- 4) Sueldos de noviembre cargados a mano: mismo nombre que los nuevos.
-- No borra nada.
-- ============================================================

ALTER TABLE personal ADD COLUMN IF NOT EXISTS cobra_aguinaldo BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS personal_aguinaldo_ajustes (
  personal_id UUID NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  -- Semestre: 1 de junio o 1 de diciembre
  periodo     DATE NOT NULL CHECK (EXTRACT(DAY FROM periodo) = 1 AND EXTRACT(MONTH FROM periodo) IN (6, 12)),
  monto       NUMERIC(14,2) NOT NULL CHECK (monto >= 0),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (personal_id, periodo)
);
ALTER TABLE personal_aguinaldo_ajustes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "aguinaldo_ajustes_super" ON personal_aguinaldo_ajustes;
CREATE POLICY "aguinaldo_ajustes_super" ON personal_aguinaldo_ajustes FOR ALL USING (es_superadmin()) WITH CHECK (es_superadmin());

-- Una sola fila con la configuración de finanzas
CREATE TABLE IF NOT EXISTS finanzas_config (
  id                BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  -- gradual: de a poco y entero desde el mes anterior al pago
  -- entero:  todo desde el inicio del semestre
  -- no:      no cuenta en Objetivos
  aguinaldo_reserva TEXT NOT NULL DEFAULT 'gradual' CHECK (aguinaldo_reserva IN ('gradual', 'entero', 'no'))
);
INSERT INTO finanzas_config (id) VALUES (TRUE) ON CONFLICT DO NOTHING;
ALTER TABLE finanzas_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "finanzas_config_super" ON finanzas_config;
CREATE POLICY "finanzas_config_super" ON finanzas_config FOR ALL USING (es_superadmin()) WITH CHECK (es_superadmin());

-- ------------------------------------------------------------
-- Sueldos cargados a mano ("Sueldo Facundo") → "Sueldo noviembre 2026 · Facundo Garay".
-- Mes y año salen de la fecha del movimiento; el nombre completo, del personal
-- cuyo nombre empieza igual. Si no hay coincidencia, queda el nombre como estaba.
-- ------------------------------------------------------------
UPDATE tes_movimientos m
SET concepto = 'Sueldo '
  || (ARRAY['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[EXTRACT(MONTH FROM m.fecha)::INT]
  || ' ' || EXTRACT(YEAR FROM m.fecha)::INT || ' · '
  || COALESCE((SELECT p.nombre FROM personal p
               WHERE lower(split_part(p.nombre, ' ', 1)) = lower(substring(m.concepto FROM '^Sueldo\s+(.+)$'))
                  OR lower(p.nombre) = lower(substring(m.concepto FROM '^Sueldo\s+(.+)$'))
               LIMIT 1),
              substring(m.concepto FROM '^Sueldo\s+(.+)$'))
WHERE m.tipo = 'egreso'
  AND m.concepto ~* '^Sueldo\s+\S'
  AND m.concepto !~ '·'
  AND m.concepto !~* '^Sueldo\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s';

NOTIFY pgrst, 'reload schema';

-- Verificación: sueldos en Tesorería
SELECT fecha, concepto, monto FROM tes_movimientos
WHERE tipo = 'egreso' AND concepto ILIKE 'Sueldo%' ORDER BY fecha DESC;
