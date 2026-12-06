// LendFlow LMS — READ-ONLY verification of the PGlite -> PostgreSQL migration.
//
// Usage: node verify-postgres-migration.mjs
//
// Read-only guarantees:
//   * PostgreSQL: session is set to default_transaction_read_only and all checks
//     run in a single READ ONLY transaction (any write would be rejected).
//   * PGlite: the original data/pglite directory is NEVER opened. It is copied
//     to a fresh temp directory and the COPY is opened for schema/data comparison;
//     the temp copy is removed afterwards.
//   * Uploads: files are only stat'ed and hashed.
//   * Output contains only table/column names, row IDs, counts, sizes and hashes —
//     never credentials or borrower values.
//
// Exit code 0 = all checks passed, 1 = at least one check failed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(serverDir, '.env');
const exportFile = path.join(serverDir, 'data', 'pglite-export.json');
const uploadsDir = path.join(serverDir, 'data', 'uploads');
const pgliteDir = path.join(serverDir, 'data', 'pglite');
const backupDir = path.join(serverDir, 'data', 'backups', '2026-12-07');

const TABLES = ['settings', 'clients', 'loans', 'transactions', 'reminder_logs', 'loan_documents', 'cibil_checks'];
const EXPECTED_COUNTS = {
  settings: 20, clients: 5, loans: 6, transactions: 15, reminder_logs: 0, loan_documents: 6, cibil_checks: 5,
};
const PK = { settings: 'key' };
const pkOf = (t) => PK[t] ?? 'id';
const FOREIGN_KEYS = [
  ['loans', 'client_id', 'clients', 'CASCADE'],
  ['transactions', 'loan_id', 'loans', 'CASCADE'],
  ['transactions', 'client_id', 'clients', 'CASCADE'],
  ['loan_documents', 'loan_id', 'loans', 'CASCADE'],
  ['loan_documents', 'client_id', 'clients', 'CASCADE'],
  ['cibil_checks', 'client_id', 'clients', 'SET NULL'],
];
const SERIAL_TABLES = TABLES.filter((t) => t !== 'settings');

let failures = 0;
const results = [];
function check(section, name, ok, info = '') {
  results.push({ section, name, ok, info });
  if (!ok) failures += 1;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${info ? `  — ${info}` : ''}`);
}
const header = (s) => console.log(`\n=== ${s} ===`);

// Normalise a value for comparison: Date -> ISO (ms, UTC); everything else as-is.
function norm(v) {
  if (v instanceof Date) return v.toISOString();
  return v;
}
// Timestamp strings from different sources -> ms-precision ISO for comparison.
function normTs(v) {
  if (v === null || v === undefined) return v;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? `INVALID(${typeof v})` : d.toISOString();
}

const SCHEMA_SQL = {
  columns: `
    SELECT table_name, ordinal_position, column_name, data_type,
           numeric_precision, numeric_scale, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ANY($1)
    ORDER BY table_name, ordinal_position`,
  constraints: `
    SELECT rel.relname AS table_name, con.conname, con.contype, pg_get_constraintdef(con.oid) AS def
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = rel.relnamespace
    WHERE n.nspname = 'public' AND rel.relname = ANY($1)
    ORDER BY rel.relname, con.conname`,
  indexes: `
    SELECT tablename AS table_name, indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = ANY($1)
    ORDER BY tablename, indexname`,
};

function hashFile(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function treeHashes(root) {
  const out = new Map();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.set(path.relative(root, p).split(path.sep).join('/'), hashFile(p));
    }
  };
  walk(root);
  return out;
}

async function main() {
  console.log('LendFlow — READ-ONLY migration verification');

  // Hash the original PGlite dir and uploads FIRST (before anything else runs).
  const pgliteBefore = treeHashes(pgliteDir);
  const uploadsBefore = treeHashes(uploadsDir);

  const env = dotenv.parse(fs.readFileSync(envFile));
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL missing from server/.env');
  const backup = JSON.parse(fs.readFileSync(exportFile, 'utf8'));

  // Temp copy of PGlite for source-of-truth comparison.
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lendflow-verify-'));
  const pgliteCopy = path.join(tmpRoot, 'pglite');
  fs.cpSync(pgliteDir, pgliteCopy, { recursive: true });
  const lite = new PGlite(pgliteCopy);

  const client = new pg.Client({ connectionString: env.DATABASE_URL, application_name: 'lendflow-verify' });
  await client.connect();
  client.on('error', () => {});

  try {
    await client.query('SET default_transaction_read_only = on');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query(`SET LOCAL TIME ZONE 'UTC'`);

    // ---------- 1. Connection ----------
    header('1. Connection');
    const info = (await client.query(
      `SELECT current_database() AS db, current_setting('server_version') AS ver,
              current_setting('transaction_read_only') AS ro`
    )).rows[0];
    check('connection', 'database is lendflow', info.db === 'lendflow', `database=${info.db}`);
    check('connection', 'PostgreSQL 17', /^17\./.test(info.ver), `version=${info.ver}`);
    check('connection', 'verification transaction is read-only', info.ro === 'on');

    // ---------- 2. Schema vs live PGlite (copy) ----------
    header('2. Schema comparison (PostgreSQL vs PGlite source)');
    for (const [kind, sql] of Object.entries(SCHEMA_SQL)) {
      const a = (await client.query(sql, [TABLES])).rows;
      const b = (await lite.query(sql, [TABLES])).rows;
      const ser = (rows) => rows.map((r) => JSON.stringify(Object.values(r).map((v) => (v === null ? null : String(v)))));
      const sa = ser(a); const sb = ser(b);
      const onlyPg = sa.filter((x) => !sb.includes(x));
      const onlyLite = sb.filter((x) => !sa.includes(x));
      const ok = onlyPg.length === 0 && onlyLite.length === 0 && sa.length === sb.length;
      check('schema', `${kind} identical`, ok, `${sa.length} in PostgreSQL, ${sb.length} in PGlite`);
      if (!ok) {
        onlyPg.forEach((x) => console.log(`      only in PostgreSQL: ${x}`));
        onlyLite.forEach((x) => console.log(`      only in PGlite:     ${x}`));
      }
    }

    // ---------- 3. Row counts ----------
    header('3. Row counts');
    for (const t of TABLES) {
      const n = (await client.query(`SELECT COUNT(*)::int AS n FROM "${t}"`)).rows[0].n;
      const nl = (await lite.query(`SELECT COUNT(*)::int AS n FROM "${t}"`)).rows[0].n;
      check('counts', `${t.padEnd(15)} ${String(n).padStart(3)}`,
        n === EXPECTED_COUNTS[t] && nl === n && backup[t].length === n,
        `expected ${EXPECTED_COUNTS[t]}, export ${backup[t].length}, PGlite ${nl}`);
    }

    // ---------- 4. Relationships ----------
    header('4. Foreign-key relationships');
    const fkDefs = (await client.query(
      `SELECT rel.relname AS child, att.attname AS col, ref.relname AS parent,
              CASE con.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL'
                   WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT' WHEN 'd' THEN 'SET DEFAULT' END AS on_delete,
              con.convalidated
       FROM pg_constraint con
       JOIN pg_class rel ON rel.oid = con.conrelid
       JOIN pg_class ref ON ref.oid = con.confrelid
       JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
       WHERE con.contype = 'f'`
    )).rows;
    for (const [child, col, parent, onDelete] of FOREIGN_KEYS) {
      const def = fkDefs.find((d) => d.child === child && d.col === col);
      check('fk', `${child}.${col} -> ${parent}(id) constraint`,
        !!def && def.parent === parent && def.on_delete === onDelete && def.convalidated,
        def ? `ON DELETE ${def.on_delete}, validated=${def.convalidated}` : 'missing');
      const orphans = (await client.query(
        `SELECT COUNT(*)::int AS n FROM "${child}" c LEFT JOIN "${parent}" p ON p.id = c."${col}"
         WHERE c."${col}" IS NOT NULL AND p.id IS NULL`
      )).rows[0].n;
      check('fk', `${child}.${col} orphan rows = 0`, orphans === 0, `orphans=${orphans}`);
    }
    check('fk', 'total FK constraints = 6', fkDefs.length === 6, `found ${fkDefs.length}`);
    // Pairing check: identical (id -> parent id) mapping as in the export
    for (const [child, col] of FOREIGN_KEYS) {
      const pgPairs = (await client.query(`SELECT id, "${col}" AS ref FROM "${child}" ORDER BY id`)).rows
        .map((r) => `${r.id}:${r.ref}`).join(',');
      const exPairs = [...backup[child]].sort((x, y) => x.id - y.id).map((r) => `${r.id}:${r[col]}`).join(',');
      check('fk', `${child}.${col} links identical to export`, pgPairs === exPairs);
    }
    const mismatchedClient = (await client.query(
      `SELECT (SELECT COUNT(*) FROM transactions t JOIN loans l ON l.id = t.loan_id WHERE t.client_id <> l.client_id)
            + (SELECT COUNT(*) FROM loan_documents d JOIN loans l ON l.id = d.loan_id WHERE d.client_id <> l.client_id) AS n`
    )).rows[0].n;
    check('fk', 'transaction/document client_id matches its loan\'s client', Number(mismatchedClient) === 0);

    // ---------- 5. Field-by-field comparison ----------
    header('5. Field-by-field comparison');
    for (const t of TABLES) {
      const pk = pkOf(t);
      const pgRows = (await client.query(`SELECT * FROM "${t}" ORDER BY "${pk}"`)).rows;
      const liteRows = (await lite.query(`SELECT * FROM "${t}" ORDER BY "${pk}"`)).rows;
      const exRows = [...backup[t]].sort((a, b) => (a[pk] < b[pk] ? -1 : a[pk] > b[pk] ? 1 : 0));
      const tsCols = new Set(
        (await client.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema='public' AND table_name=$1 AND data_type LIKE 'timestamp%'`, [t]
        )).rows.map((r) => r.column_name)
      );

      let fields = 0;
      const vsExport = []; const vsLite = [];
      const byKeyEx = new Map(exRows.map((r) => [r[pk], r]));
      const byKeyLite = new Map(liteRows.map((r) => [r[pk], r]));
      for (const row of pgRows) {
        const ex = byKeyEx.get(row[pk]); const li = byKeyLite.get(row[pk]);
        const ref = pk === 'id' ? `id=${row.id}` : `row#${pgRows.indexOf(row) + 1}`;
        if (!ex) { vsExport.push(`${ref}: missing in export`); continue; }
        if (!li) { vsLite.push(`${ref}: missing in PGlite`); continue; }
        for (const col of Object.keys(row)) {
          fields += 1;
          const isTs = tsCols.has(col);
          const a = isTs ? normTs(row[col]) : norm(row[col]);
          const e = isTs ? normTs(ex[col]) : ex[col];
          const l = isTs ? normTs(li[col]) : norm(li[col]);
          if (a !== e) vsExport.push(`${ref}.${col}`);
          if (a !== l) vsLite.push(`${ref}.${col}`);
        }
      }
      const countsOk = pgRows.length === exRows.length && pgRows.length === liteRows.length;
      check('fields', `${t.padEnd(15)} vs export`, countsOk && vsExport.length === 0,
        `${pgRows.length} rows, ${fields} fields, ${vsExport.length} mismatches`);
      check('fields', `${t.padEnd(15)} vs PGlite source`, countsOk && vsLite.length === 0,
        `${vsLite.length} mismatches (timestamps compared at ms precision)`);
      vsExport.slice(0, 10).forEach((m) => console.log(`      export mismatch: ${t} ${m}`));
      vsLite.slice(0, 10).forEach((m) => console.log(`      PGlite mismatch: ${t} ${m}`));
    }
    const nulls = (await client.query(
      `SELECT (SELECT COUNT(*) FROM cibil_checks WHERE client_id IS NULL)::int AS cibil_null_client`
    )).rows[0];
    const exNulls = backup.cibil_checks.filter((r) => r.client_id === null).length;
    check('fields', 'NULL client_id in cibil_checks preserved', nulls.cibil_null_client === exNulls,
      `PostgreSQL ${nulls.cibil_null_client}, export ${exNulls}`);

    // ---------- 6. Sequences ----------
    header('6. Serial sequences');
    for (const t of SERIAL_TABLES) {
      const r = (await client.query(
        `SELECT pg_get_serial_sequence($1, 'id') AS seq, (SELECT MAX(id) FROM "${t}") AS max_id`, [`public.${t}`]
      )).rows[0];
      if (!r.seq) { check('seq', `${t} sequence exists`, false); continue; }
      const s = (await client.query(`SELECT last_value, is_called FROM ${r.seq}`)).rows[0];
      const last = Number(s.last_value);
      const next = s.is_called ? last + 1 : last;
      const expectedNext = (r.max_id ?? 0) + 1;
      check('seq', `${t.padEnd(15)} next id = ${next}`, next === expectedNext,
        `max(id)=${r.max_id ?? '-'}, last_value=${last}, is_called=${s.is_called}`);
    }

    // ---------- 7. Documents ----------
    header('7. Uploaded documents');
    const docs = (await client.query(
      `SELECT id, loan_id, file_name, file_size, storage_rel_path FROM loan_documents ORDER BY id`
    )).rows;
    const uploadsReal = fs.realpathSync(uploadsDir);
    const inside = (p, root) => { const rel = path.relative(root, p); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); };
    const distinct = new Set();
    for (const d of docs) {
      const rel = d.storage_rel_path;
      const ex = backup.loan_documents.find((x) => x.id === d.id);
      const safe = typeof rel === 'string' && !rel.includes('\\') && !path.isAbsolute(rel) && !/^[a-zA-Z]:/.test(rel)
        && !rel.split('/').some((s) => s === '' || s === '.' || s === '..');
      const abs = path.resolve(uploadsDir, rel);
      let ok = safe && inside(abs, uploadsDir) && fs.existsSync(abs);
      let info = '';
      if (ok) {
        const real = fs.realpathSync(abs);
        const st = fs.statSync(real);
        const backupFile = path.join(backupDir, 'uploads', ...rel.split('/'));
        const sameAsBackup = fs.existsSync(backupFile) && hashFile(real) === hashFile(backupFile);
        ok = inside(real, uploadsReal) && st.isFile() && st.size === d.file_size
          && ex?.storage_rel_path === rel && sameAsBackup;
        info = `${st.size} B, path unchanged=${ex?.storage_rel_path === rel}, identical to backup=${sameAsBackup}`;
      } else {
        info = 'missing or unsafe path';
      }
      distinct.add(rel);
      check('docs', `id=${d.id} loan=${d.loan_id} ${rel}`, ok, info);
    }
    check('docs', '6 document records reference existing files', docs.length === 6 && results.filter((r) => r.section === 'docs' && !r.ok).length === 0,
      `${docs.length} records -> ${distinct.size} distinct files`);

    await client.query('ROLLBACK'); // end read-only transaction
  } finally {
    await client.end().catch(() => {});
    await lite.close().catch(() => {});
    if (tmpRoot.startsWith(os.tmpdir())) fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // ---------- 8. Originals untouched ----------
  header('8. Originals untouched');
  const pgliteAfter = treeHashes(pgliteDir);
  const uploadsAfter = treeHashes(uploadsDir);
  const same = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  check('originals', 'data/pglite unchanged during verification', same(pgliteBefore, pgliteAfter), `${pgliteAfter.size} files`);
  check('originals', 'data/uploads unchanged during verification', same(uploadsBefore, uploadsAfter), `${uploadsAfter.size} files`);
  const pgliteBackup = treeHashes(path.join(backupDir, 'pglite'));
  const uploadsBackup = treeHashes(path.join(backupDir, 'uploads'));
  check('originals', 'data/pglite identical to 2026-12-07 backup', same(pgliteAfter, pgliteBackup));
  check('originals', 'data/uploads identical to 2026-12-07 backup', same(uploadsAfter, uploadsBackup));
  check('originals', 'pglite-export.json identical to backup',
    hashFile(exportFile) === hashFile(path.join(backupDir, 'pglite-export.json')));

  // ---------- Summary ----------
  header('Summary');
  const passed = results.filter((r) => r.ok).length;
  console.log(`  ${passed} passed, ${failures} failed, ${results.length} checks total`);
  console.log(failures === 0 ? '  RESULT: VERIFIED' : '  RESULT: VERIFICATION FAILED');
  if (failures) process.exitCode = 1;
}

main().catch((err) => {
  const safe = (s) => String(s ?? '').replace(/postgres(ql)?:\/\/\S+/gi, '<database-url>');
  console.error(`\nVERIFICATION ERROR: code=${err?.code ?? '-'} message=${safe(err?.message)}`);
  process.exitCode = 1;
});
