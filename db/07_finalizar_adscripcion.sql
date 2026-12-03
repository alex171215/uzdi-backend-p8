-- E2: ejecutar manualmente después de resolver el censo E0 y validar con Dirección.
-- No se llama desde init-db.js porque los datos históricos pueden ser ambiguos.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM adolescente.adolescente WHERE uzdi_id IS NULL) THEN
    RAISE EXCEPTION 'Hay adolescentes sin UZDI; resuelva el censo antes de finalizar';
  END IF;
  IF EXISTS (
    SELECT 1 FROM adolescente.expediente e
    JOIN adolescente.adolescente a ON a.adlc_id = e.adlc_id
    WHERE e.uzdi_id IS DISTINCT FROM a.uzdi_id
  ) THEN
    RAISE EXCEPTION 'Hay expedientes con sede distinta a su adolescente';
  END IF;
END $$;
ALTER TABLE adolescente.adolescente ALTER COLUMN uzdi_id SET NOT NULL;
COMMIT;
