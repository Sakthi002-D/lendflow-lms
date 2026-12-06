
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';

const db = new PGlite('./data/pglite');

const tables = [
  'settings',
  'clients',
  'loans',
  'transactions',
  'reminder_logs',
  'loan_documents',
  'cibil_checks'
];

try {
  const backup = {};

  for (const table of tables) {
    const result = await db.query(`SELECT * FROM "${table}"`);
    backup[table] = result.rows;

    console.log(`${table}: exported ${result.rows.length} records`);
  }

  fs.writeFileSync(
    './data/pglite-export.json',
    JSON.stringify(backup, null, 2),
    'utf8'
  );

  console.log('\nExport completed successfully!');
  console.log('File: server/data/pglite-export.json');

} catch (error) {
  console.error('Export failed:', error);
  process.exitCode = 1;
} finally {
  await db.close();
}
