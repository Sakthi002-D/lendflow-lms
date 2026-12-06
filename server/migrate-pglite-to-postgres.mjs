// LendFlow LMS — one-time, safe import of pglite-export.json into PostgreSQL 17.
//
// Usage (from anywhere; paths are resolved relative to this file):
//   node migrate-pglite-to-postgres.mjs --dry-run   # full import inside a transaction, then ROLLBACK
//   node migrate-pglite-to-postgres.mjs             # same, but COMMIT
//
// Safety properties:
//   * Reads only: server/.env, data/pglite-export.json, data/uploads (stat + realpath).
//     Never opens, writes or deletes the PGlite database or any uploaded file.
//   * Does not import src/db.ts, so no seed / demo / clear functions can run.
//   * Validates the export (tables, counts, exact columns, types, NOT NULL,
//     uniqueness, foreign keys) and every document path/file BEFORE connecting.
//   * Refuses to run if the database is not `lendflow`, is not PostgreSQL 17,
//     or if any LendFlow table already exists (no duplicate imports, no merges).
//   * Schema creation + import + sequence reset + in-transaction verification
//     happen in ONE transaction; any failure rolls everything back.
//   * Logs only table names, counts, row IDs and column names — never
//     credentials or borrower values (PostgreSQL error `detail` is suppressed
//     because it can contain key values).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const DRY_RUN = process.argv.includes('--dry-run');

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(serverDir, '.env');
const exportFile = path.join(serverDir, 'data', 'pglite-export.json');
const uploadsDir = path.join(serverDir, 'data', 'uploads');
const schemaFile = path.join(serverDir, 'migrations', '001_schema.sql');

const EXPECTED_DB = 'lendflow';
const EXPECTED_PG_MAJOR = 17;

// Parent tables before dependent tables.
const TABLE_ORDER = [
  'settings',
  'clients',
  'loans',
  'transactions',
  'reminder_logs',
  'loan_documents',
  'cibil_checks',
];

const EXPECTED_COUNTS = {
  settings: 20,
  clients: 5,
  loans: 6,
  transactions: 15,
  reminder_logs: 0,
  loan_documents: 6,
  cibil_checks: 5,
};

// Exact column definitions (order, type, nullability) from src/db.ts initSchema.
// type: int | text | numeric | bool | ts ; nn = NOT NULL
const COLUMNS = {
  settings: [
    ['key', 'text', true], ['value', 'text', true],
  ],
  clients: [
    ['id', 'int', true], ['code', 'text', true], ['full_name', 'text', true], ['phone', 'text', true],
    ['email', 'text', false], ['address', 'text', false], ['id_proof_ref', 'text', false], ['notes', 'text', false],
    ['created_at', 'ts', false], ['pan_number', 'text', false], ['cibil_score', 'int', false],
    ['cibil_band', 'text', false], ['cibil_report_json', 'text', false], ['cibil_checked_at', 'text', false],
  ],
  loans: [
    ['id', 'int', true], ['loan_code', 'text', true], ['client_id', 'int', true],
    ['principal_disbursed', 'numeric', true], ['principal_outstanding', 'numeric', true],
    ['monthly_interest_rate', 'numeric', true], ['interest_type', 'text', true], ['disbursement_date', 'text', true],
    ['due_day', 'int', true], ['maturity_date', 'text', false], ['collateral_note', 'text', false],
    ['status', 'text', true], ['closed_date', 'text', false], ['notes', 'text', false], ['created_at', 'ts', false],
    ['loan_category', 'text', true], ['asset_type', 'text', false], ['property_identifier', 'text', false],
    ['collateral_value', 'numeric', true], ['ltv_limit_percent', 'numeric', true],
    ['cibil_score_at_disbursement', 'int', false], ['policy_override', 'bool', false], ['override_reason', 'text', false],
  ],
  transactions: [
    ['id', 'int', true], ['receipt_no', 'text', true], ['loan_id', 'int', true], ['client_id', 'int', true],
    ['tx_type', 'text', true], ['tx_date', 'text', true], ['total_amount', 'numeric', true],
    ['interest_component', 'numeric', true], ['principal_component', 'numeric', true], ['payment_mode', 'text', true],
    ['reference_no', 'text', false], ['balance_principal_after', 'numeric', true], ['notes', 'text', false],
    ['created_at', 'ts', false],
  ],
  reminder_logs: [
    ['id', 'int', true], ['reminder_key', 'text', true], ['status', 'text', true],
    ['snoozed_until', 'text', false], ['updated_at', 'ts', false],
  ],
  loan_documents: [
    ['id', 'int', true], ['loan_id', 'int', true], ['client_id', 'int', true], ['doc_category', 'text', true],
    ['title', 'text', true], ['file_name', 'text', true], ['mime_type', 'text', true], ['file_size', 'int', true],
    ['storage_rel_path', 'text', true], ['notes', 'text', false], ['created_at', 'ts', false],
  ],
  cibil_checks: [
    ['id', 'int', true], ['pan_number', 'text', true], ['applicant_name', 'text', false], ['client_id', 'int', false],
    ['score', 'int', true], ['score_band', 'text', true], ['source', 'text', true], ['report_json', 'text', true],
    ['checked_at', 'ts', false],
  ],
};

const PRIMARY_KEY = {
  settings: 'key', clients: 'id', loans: 'id', transactions: 'id',
  reminder_logs: 'id', loan_documents: 'id', cibil_checks: 'id',
};

const UNIQUE_COLUMNS = {
  clients: ['code'], loans: ['loan_code'], transactions: ['receipt_no'], reminder_logs: ['reminder_key'],
};

// [child table, column, parent table, nullable]
const FOREIGN_KEYS = [
  ['loans', 'client_id', 'clients', false],
  ['transactions', 'loan_id', 'loans', false],
  ['transactions', 'client_id', 'clients', false],
  ['loan_documents', 'loan_id', 'loans', false],
  ['loan_documents', 'client_id', 'clients', false],
  ['cibil_checks', 'client_id', 'clients', true],
];

const SERIAL_TABLES = TABLE_ORDER.filter((t) => t !== 'settings');

class MigrationError extends Error {}
const fail = (msg) => { throw new MigrationError(msg); };
const log = (msg = '') => console.log(msg);

const INT4_MAX = 2147483647;
const NUMERIC_RE = /^-?\d+(\.\d+)?$/;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

function checkValue(table, rowRef, [col, type, notNull], v) {
  const where = `${table} row ${rowRef}, column ${col}`;
  if (v === null || v === undefined) {
    if (v === undefined) fail(`${where}: missing`);
    if (notNull) fail(`${where}: NULL in NOT NULL column`);
    return;
  }
  switch (type) {
    case 'int':
      if (!Number.isInteger(v) || Math.abs(v) > INT4_MAX) fail(`${where}: expected INTEGER`);
      break;
    case 'numeric':
      if (typeof v !== 'string' || !NUMERIC_RE.test(v)) fail(`${where}: expected NUMERIC string`);
      break;
    case 'text':
      if (typeof v !== 'string') fail(`${where}: expected TEXT`);
      if (v.includes('\u0000')) fail(`${where}: contains NUL byte (not storable in PostgreSQL TEXT)`);
      break;
    case 'bool':
      if (typeof v !== 'boolean') fail(`${where}: expected BOOLEAN`);
      break;
    case 'ts':
      if (typeof v !== 'string' || !ISO_TS_RE.test(v) || Number.isNaN(Date.parse(v))) fail(`${where}: expected ISO timestamp`);
      break;
    default:
      fail(`internal: unknown type ${type}`);
  }
}

// ---------- Stage A: offline validation (no database connection yet) ----------

function validateExport(backup) {
  log('Validating export file...');
  const topKeys = Object.keys(backup).sort();
  const expectedKeys = [...TABLE_ORDER].sort();
  if (JSON.stringify(topKeys) !== JSON.stringify(expectedKeys)) {
    fail(`Export tables mismatch. Expected: ${expectedKeys.join(', ')}; found: ${topKeys.join(', ')}`);
  }

  for (const table of TABLE_ORDER) {
    const rows = backup[table];
    if (!Array.isArray(rows)) fail(`${table}: not an array`);
    if (rows.length !== EXPECTED_COUNTS[table]) {
      fail(`${table}: expected ${EXPECTED_COUNTS[table]} records, found ${rows.length}`);
    }
    const cols = COLUMNS[table];
    const expectedColNames = cols.map((c) => c[0]);
    const pk = PRIMARY_KEY[table];
    const seen = { [pk]: new Set() };
    for (const u of UNIQUE_COLUMNS[table] ?? []) seen[u] = new Set();

    rows.forEach((row, idx) => {
      const ref = pk === 'id' && Number.isInteger(row?.id) ? `id=${row.id}` : `#${idx + 1}`;
      if (row === null || typeof row !== 'object' || Array.isArray(row)) fail(`${table} ${ref}: not an object`);
      const keys = Object.keys(row);
      const extra = keys.filter((k) => !expectedColNames.includes(k));
      const missing = expectedColNames.filter((k) => !keys.includes(k));
      if (extra.length || missing.length) {
        fail(`${table} ${ref}: column mismatch (unexpected: [${extra.join(', ')}], missing: [${missing.join(', ')}])`);
      }
      for (const c of cols) checkValue(table, ref, c, row[c[0]]);
      for (const [col, set] of Object.entries(seen)) {
        if (row[col] === null) continue;
        if (set.has(row[col])) fail(`${table} ${ref}: duplicate value in unique column ${col}`);
        set.add(row[col]);
      }
    });
    log(`  ${table.padEnd(15)} ${String(rows.length).padStart(3)} records  columns OK  types OK  keys unique`);
  }

  const ids = (t) => new Set(backup[t].map((r) => r.id));
  for (const [child, col, parent, nullable] of FOREIGN_KEYS) {
    const parentIds = ids(parent);
    for (const r of backup[child]) {
      if (r[col] === null && nullable) continue;
      if (!parentIds.has(r[col])) fail(`${child} id=${r.id}: ${col} references missing ${parent} row`);
    }
  }
  log(`  foreign keys: all ${FOREIGN_KEYS.length} relationships resolve in the export`);

  // Documents must belong to a loan of the same client (consistency check).
  const loanClient = new Map(backup.loans.map((l) => [l.id, l.client_id]));
  for (const d of backup.loan_documents) {
    if (loanClient.get(d.loan_id) !== d.client_id) fail(`loan_documents id=${d.id}: client_id does not match the loan's client`);
  }
  for (const t of backup.transactions) {
    if (loanClient.get(t.loan_id) !== t.client_id) fail(`transactions id=${t.id}: client_id does not match the loan's client`);
  }
  log('  consistency: transaction/document client_id matches its loan\'s client');
}

function validateDocuments(backup) {
  log('Validating uploaded document files...');
  if (!fs.existsSync(uploadsDir) || !fs.statSync(uploadsDir).isDirectory()) fail('uploads directory not found');
  const uploadsReal = fs.realpathSync(uploadsDir);
  const inside = (p, root) => {
    const rel = path.relative(root, p);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };

  const distinct = new Set();
  for (const d of backup.loan_documents) {
    const rel = d.storage_rel_path;
    const where = `loan_documents id=${d.id}`;
    if (typeof rel !== 'string' || rel.trim() === '') fail(`${where}: empty storage_rel_path`);
    if (rel.includes('\\') || rel.includes('\u0000') || /^[a-zA-Z]:/.test(rel) || rel.startsWith('/') || path.isAbsolute(rel)) {
      fail(`${where}: storage_rel_path must be a relative POSIX path`);
    }
    const segments = rel.split('/');
    if (segments.some((s) => s === '' || s === '.' || s === '..')) fail(`${where}: storage_rel_path contains illegal segment`);

    const abs = path.resolve(uploadsDir, rel);
    if (!inside(abs, uploadsDir)) fail(`${where}: storage_rel_path escapes uploads directory`);
    if (!fs.existsSync(abs)) fail(`${where}: file missing (${rel})`);
    const real = fs.realpathSync(abs);
    if (!inside(real, uploadsReal)) fail(`${where}: file resolves outside uploads directory (symlink?)`);
    const st = fs.statSync(real);
    if (!st.isFile()) fail(`${where}: not a regular file (${rel})`);
    if (st.size !== d.file_size) fail(`${where}: size mismatch for ${rel} (record ${d.file_size} B, disk ${st.size} B)`);
    if (path.posix.basename(rel) !== d.file_name) fail(`${where}: file_name does not match storage_rel_path`);
    distinct.add(rel);
    log(`  id=${d.id}  ${rel}  ${st.size} B  OK`);
  }
  log(`  ${backup.loan_documents.length} document records -> ${distinct.size} distinct files, all present, sizes match`);
}

function checkDatabaseUrl(url) {
  let u;
  try { u = new URL(url); } catch { fail('DATABASE_URL is not a valid URL'); }
  if (!['postgres:', 'postgresql:'].includes(u.protocol)) fail('DATABASE_URL is not a postgres:// URL');
  const dbName = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (dbName !== EXPECTED_DB) fail(`DATABASE_URL does not point at database "${EXPECTED_DB}"`);
  log(`Target: host=${u.hostname} port=${u.port || '5432'} database=${dbName} user=${decodeURIComponent(u.username)}`);
}

// ---------- Stage B: database import (single transaction) ----------

async function tableExists(client, table) {
  const r = await client.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public.${table}`]);
  return r.rows[0].present;
}

async function importAll(client, backup, schemaSql) {
  const info = await client.query(
    `SELECT current_database() AS db, current_setting('server_version_num')::int AS ver`
  );
  if (info.rows[0].db !== EXPECTED_DB) fail(`Connected database is "${info.rows[0].db}", expected "${EXPECTED_DB}"`);
  const major = Math.floor(info.rows[0].ver / 10000);
  if (major !== EXPECTED_PG_MAJOR) fail(`PostgreSQL major version is ${major}, expected ${EXPECTED_PG_MAJOR}`);
  log(`Connected: database=${info.rows[0].db}, PostgreSQL ${major}`);

  const existing = [];
  for (const t of TABLE_ORDER) if (await tableExists(client, t)) existing.push(t);
  if (existing.length) {
    fail(`Refusing to import: table(s) already exist in "${EXPECTED_DB}": ${existing.join(', ')}. ` +
      'Nothing was changed. (Prevents duplicate imports.)');
  }
  log('Pre-check: no LendFlow tables exist yet — safe to proceed');

  await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
  // Interpret any zone-less timestamp text as UTC (the export uses explicit Z anyway).
  await client.query(`SET LOCAL TIME ZONE 'UTC'`);

  log('Creating schema (migrations/001_schema.sql)...');
  await client.query(schemaSql);

  log('Importing records (parents first)...');
  for (const table of TABLE_ORDER) {
    const rows = backup[table];
    const cols = COLUMNS[table].map((c) => c[0]);
    const sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(', ')}) ` +
      `VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`;
    for (const row of rows) {
      const res = await client.query(sql, cols.map((c) => row[c]));
      if (res.rowCount !== 1) fail(`${table}: insert affected ${res.rowCount} rows`);
    }
    log(`  ${table.padEnd(15)} imported ${rows.length}`);
  }

  log('Resetting serial sequences...');
  for (const table of SERIAL_TABLES) {
    const r = await client.query(
      `SELECT setval(pg_get_serial_sequence($1, 'id'),
                     COALESCE((SELECT MAX(id) FROM "${table}"), 1),
                     (SELECT COUNT(*) > 0 FROM "${table}")) AS v,
              (SELECT MAX(id) FROM "${table}") AS max_id`,
      [`public.${table}`]
    );
    const { max_id: maxId } = r.rows[0];
    log(`  ${table.padEnd(15)} max(id)=${maxId ?? '-'}  next id=${(maxId ?? 0) + 1}`);
  }

  log('Verifying inside the transaction before COMMIT...');
  for (const table of TABLE_ORDER) {
    const r = await client.query(`SELECT COUNT(*)::int AS n FROM "${table}"`);
    if (r.rows[0].n !== EXPECTED_COUNTS[table]) fail(`${table}: count ${r.rows[0].n} != expected ${EXPECTED_COUNTS[table]}`);
  }
  for (const [child, col, parent] of FOREIGN_KEYS) {
    const r = await client.query(
      `SELECT COUNT(*)::int AS n FROM "${child}" c LEFT JOIN "${parent}" p ON p.id = c."${col}"
       WHERE c."${col}" IS NOT NULL AND p.id IS NULL`
    );
    if (r.rows[0].n !== 0) fail(`${child}.${col}: ${r.rows[0].n} orphan rows`);
  }
  log('  counts match expected; 0 orphan rows across all foreign keys');

  if (DRY_RUN) {
    await client.query('ROLLBACK');
    log('\nDRY RUN: everything succeeded and was ROLLED BACK. The database is unchanged.');
    return;
  }
  await client.query('COMMIT');
  log('\nCOMMITTED.');

  log('\nPost-commit row counts:');
  for (const table of TABLE_ORDER) {
    const r = await client.query(`SELECT COUNT(*)::int AS n FROM "${table}"`);
    log(`  ${table.padEnd(15)} ${String(r.rows[0].n).padStart(3)} / expected ${EXPECTED_COUNTS[table]}`);
  }
}

// ---------- main ----------

async function main() {
  log(`LendFlow PGlite -> PostgreSQL migration${DRY_RUN ? ' (DRY RUN)' : ''}\n`);

  if (!fs.existsSync(envFile)) fail('server/.env not found');
  const env = dotenv.parse(fs.readFileSync(envFile));
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) fail('DATABASE_URL is missing from server/.env');
  checkDatabaseUrl(databaseUrl);

  if (!fs.existsSync(exportFile)) fail('data/pglite-export.json not found');
  if (!fs.existsSync(schemaFile)) fail('migrations/001_schema.sql not found');
  let backup;
  try { backup = JSON.parse(fs.readFileSync(exportFile, 'utf8')); } catch { fail('pglite-export.json is not valid JSON'); }
  const schemaSql = fs.readFileSync(schemaFile, 'utf8');

  validateExport(backup);
  validateDocuments(backup);
  log('\nOffline validation passed.\n');

  const client = new pg.Client({ connectionString: databaseUrl, application_name: 'lendflow-migration' });
  let inTx = false;
  try {
    await client.connect();
    client.on('error', () => {});
    inTx = true;
    await importAll(client, backup, schemaSql);
    inTx = false;
  } catch (err) {
    if (inTx) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  if (err instanceof MigrationError) {
    console.error(`\nMIGRATION STOPPED: ${err.message}`);
  } else {
    // Do not print err.detail / err.stack: PostgreSQL details can contain key values.
    const safe = (s) => String(s ?? '').replace(/postgres(ql)?:\/\/\S+/gi, '<database-url>');
    console.error('\nMIGRATION STOPPED: database or runtime error');
    console.error(`  code=${err?.code ?? '-'} table=${err?.table ?? '-'} constraint=${err?.constraint ?? '-'}`);
    console.error(`  message=${safe(err?.message)}`);
  }
  console.error('Any partial work was rolled back. PGlite data and uploads were not touched.');
  process.exitCode = 1;
});
