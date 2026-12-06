
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite('./data/pglite');

try {
  const tables = [
    'settings',
    'clients',
    'loans',
    'transactions',
    'reminder_logs',
    'loan_documents',
    'cibil_checks'
  ];

  console.log('\n===== EXISTING PGLITE DATABASE =====\n');

  for (const table of tables) {
    const result = await db.query(
      `SELECT COUNT(*)::int AS total FROM "${table}"`
    );

    console.log(`${table}: ${result.rows[0].total}`);
  }

  console.log('\n===== INSPECTION COMPLETED =====');
} catch (error) {
  console.error('Inspection failed:', error.message);
} finally {
  await db.close();
}
