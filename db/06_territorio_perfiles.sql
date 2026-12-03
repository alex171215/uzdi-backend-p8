-- Migración compatible con bases existentes. Ejecutar después de 02_seguridad_rbac.sql.
BEGIN;

ALTER TABLE adolescente.adolescente ADD COLUMN IF NOT EXISTS uzdi_id INT4;
CREATE INDEX IF NOT EXISTS idx_adolescente_uzdi_id ON adolescente.adolescente(uzdi_id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_adolescente_uzdi') THEN
    ALTER TABLE adolescente.adolescente ADD CONSTRAINT fk_adolescente_uzdi
      FOREIGN KEY (uzdi_id) REFERENCES estructura_institucional.uzdi(uzdi_id)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

-- Solo se asigna automáticamente una sede cuando TODOS los expedientes coinciden.
WITH sede_unica AS (
  SELECT adlc_id, MIN(uzdi_id) AS uzdi_id
  FROM adolescente.expediente
  GROUP BY adlc_id
  HAVING COUNT(DISTINCT uzdi_id) = 1
)
UPDATE adolescente.adolescente a SET uzdi_id = s.uzdi_id
FROM sede_unica s WHERE a.adlc_id = s.adlc_id AND a.uzdi_id IS NULL;

UPDATE seguridad.prfl SET prflnmbr = 'Jurídico' WHERE prflcdgo = 'LEGAL';
UPDATE seguridad.prfl SET prflnmbr = 'Líder UZDI' WHERE prflcdgo = 'CORD';
UPDATE seguridad.prfl SET prflnmbr = 'Talleres' WHERE prflcdgo = 'EDUC';
INSERT INTO seguridad.prfl(prflcdgo, prflnmbr, prfldscr, estado)
SELECT 'SADM', 'Superadministrador TICs', 'Administración técnica y permisos', 'V'
WHERE NOT EXISTS (SELECT 1 FROM seguridad.prfl WHERE prflcdgo = 'SADM');

-- La cuenta creada por la semilla es técnica; otras cuentas ADM requieren inventario.
INSERT INTO seguridad.prpf(prsn_id, prfl_id, estado)
SELECT u.prsn_id, p.prfl_id, 'V' FROM seguridad.prsn u
JOIN seguridad.prfl p ON p.prflcdgo = 'SADM'
WHERE u.prsnlogn = 'admin'
  AND u.prsnobsr = 'Usuario inicial creado por 02_seguridad_rbac.sql'
ON CONFLICT (prsn_id, prfl_id) DO UPDATE SET estado = 'V';
UPDATE seguridad.prpf a SET estado = 'F'
FROM seguridad.prsn u, seguridad.prfl p
WHERE a.prsn_id = u.prsn_id AND a.prfl_id = p.prfl_id
  AND u.prsnlogn = 'admin'
  AND u.prsnobsr = 'Usuario inicial creado por 02_seguridad_rbac.sql'
  AND p.prflcdgo = 'ADM';

UPDATE seguridad.sesn SET sesnfcfn = NOW(), estado = 'F'
WHERE prfl_id IN (SELECT prfl_id FROM seguridad.prfl WHERE prflcdgo = 'JUEZ')
  AND sesnfcfn IS NULL;
UPDATE seguridad.prpf SET estado = 'F'
WHERE prfl_id IN (SELECT prfl_id FROM seguridad.prfl WHERE prflcdgo = 'JUEZ');
UPDATE seguridad.prms SET estado = 'F'
WHERE prfl_id IN (SELECT prfl_id FROM seguridad.prfl WHERE prflcdgo = 'JUEZ');
UPDATE seguridad.prfl SET estado = 'F' WHERE prflcdgo = 'JUEZ';

INSERT INTO seguridad.accn(mdlo_id, accnnmbr, accndscr, accnaudt, estado)
SELECT 1, 'users.asignar-perfiles', 'Asignar perfiles al usuario', 1, 'V'
WHERE NOT EXISTS (SELECT 1 FROM seguridad.accn WHERE accnnmbr = 'users.asignar-perfiles');
INSERT INTO seguridad.accn(mdlo_id, accnnmbr, accndscr, accnaudt, estado)
SELECT 7, 'reportes.exportar', 'Exportar reportes', 1, 'V'
WHERE NOT EXISTS (SELECT 1 FROM seguridad.accn WHERE accnnmbr = 'reportes.exportar');

-- 02 puede haberse ejecutado al arrancar: sustituimos su matriz amplia por la nueva.
UPDATE seguridad.prms SET estado = 'F'
WHERE prfl_id IN (SELECT prfl_id FROM seguridad.prfl WHERE prflcdgo IN ('ADM','SADM','CORD','LEGAL','CONS'));

WITH reglas(codigo, patron) AS (VALUES
  ('SADM','users.%'), ('SADM','persona.%'), ('SADM','perfil.%'),
  ('SADM','accion.%'), ('SADM','permiso.%'), ('SADM','sesion.%'),
  ('SADM','historial.%'), ('SADM','provincia.%'), ('SADM','canton.%'),
  ('SADM','uzdi.%'), ('SADM','infraccion.%'), ('SADM','medida-socioeducativa.%'),
  ('SADM','nacionalidad.%'), ('SADM','estado-civil.%'), ('SADM','etnia.%'),
  ('SADM','gdo.%'), ('SADM','tipo-parentesco.%'), ('SADM','tipo-documento.%'),
  ('ADM','users.consultar'), ('ADM','users.crear'), ('ADM','users.actualizar'),
  ('ADM','users.eliminar'), ('ADM','perfil.consultar'), ('ADM','uzdi.consultar'),
  ('ADM','NOSEG:%.consultar'), ('ADM','reportes.exportar'),
  ('CORD','NOSEG:%.consultar'), ('CORD','users.consultar'),
  ('CORD','perfil.consultar'), ('CORD','reportes.exportar'),
  ('CORD','adolescente.crear'), ('CORD','adolescente.actualizar'),
  ('CORD','expediente.crear'), ('CORD','expediente.actualizar'),
  ('CORD','medida-expediente.crear'), ('CORD','medida-expediente.actualizar'),
  ('CORD','representante.crear'), ('CORD','representante.actualizar'),
  ('CORD','adolescente-representante.crear'), ('CORD','adolescente-representante.actualizar'),
  ('CORD','taller.crear'), ('CORD','taller.actualizar'),
  ('CORD','asistencia-taller.crear'), ('CORD','asistencia-taller.actualizar'),
  ('CORD','documento-expediente.crear'), ('CORD','documento-expediente.actualizar'),
  ('LEGAL','NOSEG:%.consultar'), ('LEGAL','expediente.%'),
  ('LEGAL','medida-expediente.%'), ('LEGAL','documento-expediente.%'),
  ('LEGAL','adolescente.crear'), ('LEGAL','adolescente.actualizar'),
  ('CONS','NOSEG:%.consultar')
)
INSERT INTO seguridad.prms(prfl_id, accn_id, estado)
SELECT DISTINCT p.prfl_id, a.accn_id, 'V'
FROM reglas r JOIN seguridad.prfl p ON p.prflcdgo = r.codigo
JOIN seguridad.accn a ON a.accnnmbr LIKE REPLACE(r.patron,'NOSEG:','')
WHERE (r.patron NOT LIKE 'NOSEG:%' OR NOT EXISTS (
  SELECT 1 FROM (VALUES ('users'),('persona'),('perfil'),('accion'),
    ('permiso'),('sesion'),('historial')) AS sec(recurso)
  WHERE a.accnnmbr LIKE sec.recurso || '.%'
))
AND NOT (r.codigo = 'CONS' AND a.accnnmbr LIKE 'documento-expediente.%')
ON CONFLICT (prfl_id, accn_id) DO UPDATE SET estado = 'V';

COMMIT;

-- Estos casos requieren adscripción manual antes de exigir NOT NULL.
SELECT COUNT(*) AS adolescentes_sin_uzdi FROM adolescente.adolescente WHERE uzdi_id IS NULL;
SELECT adlc_id, COUNT(DISTINCT uzdi_id) AS sedes
FROM adolescente.expediente GROUP BY adlc_id HAVING COUNT(DISTINCT uzdi_id) > 1;
