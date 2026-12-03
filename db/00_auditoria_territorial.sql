-- E0: ejecutar en una copia de la base antes de 06_territorio_perfiles.sql.
-- Solo lectura. Resolver las excepciones con Dirección Nacional antes de SET NOT NULL.
SELECT 'usuarios_sin_sede' AS caso, COUNT(*) AS total
FROM seguridad.prsn WHERE estado = 'V' AND uzdi_id IS NULL
UNION ALL
SELECT 'adolescentes_sin_expediente', COUNT(*)
FROM adolescente.adolescente a WHERE a.estado = 'V' AND NOT EXISTS
  (SELECT 1 FROM adolescente.expediente e WHERE e.adlc_id = a.adlc_id)
UNION ALL
SELECT 'adolescentes_multisede', COUNT(*) FROM (
  SELECT adlc_id FROM adolescente.expediente GROUP BY adlc_id
  HAVING COUNT(DISTINCT uzdi_id) > 1
) x
UNION ALL
SELECT 'representantes_multisede', COUNT(*) FROM (
  SELECT v.repr_id FROM contexto_familiar.adolescente_representante v
  JOIN adolescente.adolescente a ON a.adlc_id = v.adlc_id
  JOIN adolescente.expediente e ON e.adlc_id = a.adlc_id
  WHERE v.estado = 'V' GROUP BY v.repr_id
  HAVING COUNT(DISTINCT e.uzdi_id) > 1
) x
UNION ALL
SELECT 'sesiones_juez_abiertas', COUNT(*) FROM seguridad.sesn s
  JOIN seguridad.prfl p ON p.prfl_id = s.prfl_id
  WHERE p.prflcdgo = 'JUEZ' AND s.sesnfcfn IS NULL
UNION ALL
SELECT 'perfiles_codigo_duplicado', COUNT(*) FROM (
  SELECT prflcdgo FROM seguridad.prfl GROUP BY prflcdgo HAVING COUNT(*) > 1
) x;

SELECT a.adlc_id, COUNT(DISTINCT e.uzdi_id) AS sedes,
       ARRAY_AGG(DISTINCT e.uzdi_id) AS uzdi_ids
FROM adolescente.adolescente a
LEFT JOIN adolescente.expediente e ON e.adlc_id = a.adlc_id
GROUP BY a.adlc_id
HAVING COUNT(DISTINCT e.uzdi_id) <> 1;
