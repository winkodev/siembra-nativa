-- ============================================================
-- SIEMBRA NATIVA CLUB - Socios exceptuados del comprobante
-- Ejecutar COMPLETO en: Supabase Dashboard → SQL Editor (se puede repetir)
-- Requiere: dolar-precios-libro-actas.sql
--
-- Con el comprobante obligatorio activado, un socio con esta tilde puede
-- pedir sin adjuntarlo y su pedido se aprueba igual. Lo marca solo un admin.
-- No borra nada.
-- ============================================================

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS sin_comprobante BOOLEAN NOT NULL DEFAULT FALSE;

-- El socio no puede marcarse la excepción a sí mismo
CREATE OR REPLACE FUNCTION proteger_campos_perfil()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(get_my_role()::TEXT, '') = 'admin' THEN
    RETURN NEW;
  END IF;
  IF NEW.rol IS DISTINCT FROM OLD.rol
     OR NEW.superadmin IS DISTINCT FROM OLD.superadmin
     OR NEW.estado IS DISTINCT FROM OLD.estado
     OR NEW.compra_habilitada IS DISTINCT FROM OLD.compra_habilitada
     OR NEW.notas_admin IS DISTINCT FROM OLD.notas_admin
     OR NEW.reprocann_vencimiento IS DISTINCT FROM OLD.reprocann_vencimiento
     OR NEW.libro_actas IS DISTINCT FROM OLD.libro_actas
     OR NEW.sin_comprobante IS DISTINCT FROM OLD.sin_comprobante
     -- Al subir un certificado nuevo, el socio solo puede dejarlo pendiente
     OR (NEW.reprocann_estado IS DISTINCT FROM OLD.reprocann_estado AND NEW.reprocann_estado::TEXT <> 'pendiente')
  THEN
    RAISE EXCEPTION 'No podés modificar ese dato de tu perfil';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

NOTIFY pgrst, 'reload schema';

-- Verificación: socios exceptuados
SELECT nombre FROM profiles WHERE sin_comprobante;
