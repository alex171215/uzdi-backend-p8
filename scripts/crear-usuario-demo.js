/**
 * Crea (o actualiza) un usuario de demostración con una sede y un perfil.
 * Es idempotente: se puede ejecutar varias veces.
 *
 * Uso (Windows, cmd):
 *   set "DATABASE_URL=postgresql://..."
 *   set "DEMO_PASSWORD=una-clave-que-elijas"
 *   node scripts/crear-usuario-demo.js
 *
 * Variables opcionales:
 *   DEMO_LOGIN   (por defecto liderdemo)
 *   DEMO_PERFIL  (por defecto CORD = Líder UZDI)
 *   DEMO_UZDI    (por defecto 1)
 *
 * No hay contraseña por defecto a propósito: este script no debe dejar en
 * ninguna base un usuario con una clave pública.
 */
const { Client } = require('pg');
const bcrypt = require('bcrypt');

function opcionesSsl(url) {
  if (process.env.DB_SSL === 'false') return false;
  if (process.env.DB_SSL === 'true' || /sslmode=require/.test(url)) {
    return { rejectUnauthorized: false };
  }
  return /\.render\.com/.test(url) ? { rejectUnauthorized: false } : false;
}

async function main() {
  const url = process.env.DATABASE_URL;
  const clave = process.env.DEMO_PASSWORD;
  if (!url) throw new Error('DATABASE_URL no está definida');
  if (!clave || clave.length < 8) {
    throw new Error('Defina DEMO_PASSWORD con al menos 8 caracteres');
  }
  const login = process.env.DEMO_LOGIN || 'liderdemo';
  const perfil = (process.env.DEMO_PERFIL || 'CORD').toUpperCase();
  const uzdiId = Number(process.env.DEMO_UZDI || 1);

  const client = new Client({ connectionString: url, ssl: opcionesSsl(url) });
  await client.connect();
  try {
    const sede = await client.query(
      "SELECT uzdi_id FROM estructura_institucional.uzdi WHERE uzdi_id = $1 AND estado = 'V'",
      [uzdiId],
    );
    if (!sede.rowCount) throw new Error(`No existe una UZDI activa con id ${uzdiId}`);
    const pf = await client.query(
      "SELECT prfl_id, prflnmbr FROM seguridad.prfl WHERE prflcdgo = $1 AND estado = 'V'",
      [perfil],
    );
    if (!pf.rowCount) throw new Error(`No existe un perfil activo con código ${perfil}`);

    const hash = await bcrypt.hash(clave, 10);
    await client.query('BEGIN');
    const u = await client.query(
      `INSERT INTO seguridad.prsn
         (uzdi_id, tppr_id, prsnnmbr, prsnapll, prsnmail, prsnlogn, prsnpass, prsnobsr, estado)
       VALUES ($1, (SELECT MIN(tppr_id) FROM seguridad.tipo_persona),
               'Usuario', 'Demostración', $2, $3, $4, 'Usuario de demostración', 'V')
       ON CONFLICT (prsnlogn) DO UPDATE
         SET prsnpass = EXCLUDED.prsnpass, uzdi_id = EXCLUDED.uzdi_id, estado = 'V'
       RETURNING prsn_id`,
      [uzdiId, `${login}@uzdi.local`, login, hash],
    );
    await client.query(
      `INSERT INTO seguridad.prpf (prsn_id, prfl_id, estado) VALUES ($1, $2, 'V')
       ON CONFLICT (prsn_id, prfl_id) DO UPDATE SET estado = 'V'`,
      [u.rows[0].prsn_id, pf.rows[0].prfl_id],
    );
    await client.query('COMMIT');
    console.log(
      `[demo] ✔ usuario "${login}" listo: perfil ${pf.rows[0].prflnmbr}, UZDI ${uzdiId}`,
    );
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error('[demo] ✘', e.message);
  process.exit(1);
});
