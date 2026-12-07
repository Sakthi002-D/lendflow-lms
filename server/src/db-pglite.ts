import { PGlite } from '@electric-sql/pglite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkCibilByPan } from './credit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../data/pglite');
export const uploadsDir = path.resolve(__dirname, '../data/uploads');

let dbInstance: PGlite | null = null;

export async function getDb(): Promise<PGlite> {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
  dbInstance = new PGlite(dataDir);
  await initSchema(dbInstance);
  return dbInstance;
}

async function initSchema(db: PGlite): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clients (
      id SERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      id_proof_ref TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS loans (
      id SERIAL PRIMARY KEY,
      loan_code TEXT UNIQUE NOT NULL,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      principal_disbursed NUMERIC(14, 2) NOT NULL,
      principal_outstanding NUMERIC(14, 2) NOT NULL,
      monthly_interest_rate NUMERIC(6, 3) NOT NULL,
      interest_type TEXT NOT NULL DEFAULT 'REDUCING',
      disbursement_date TEXT NOT NULL,
      due_day INTEGER NOT NULL,
      maturity_date TEXT DEFAULT '',
      collateral_note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      closed_date TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id SERIAL PRIMARY KEY,
      receipt_no TEXT UNIQUE NOT NULL,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      tx_type TEXT NOT NULL,
      tx_date TEXT NOT NULL,
      total_amount NUMERIC(14, 2) NOT NULL,
      interest_component NUMERIC(14, 2) NOT NULL DEFAULT 0,
      principal_component NUMERIC(14, 2) NOT NULL DEFAULT 0,
      payment_mode TEXT NOT NULL DEFAULT 'UPI',
      reference_no TEXT DEFAULT '',
      balance_principal_after NUMERIC(14, 2) NOT NULL,
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS reminder_logs (
      id SERIAL PRIMARY KEY,
      reminder_key TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL,
      snoozed_until TEXT DEFAULT '',
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS loan_documents (
      id SERIAL PRIMARY KEY,
      loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      doc_category TEXT NOT NULL DEFAULT 'PROMISSORY_NOTE',
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      storage_rel_path TEXT NOT NULL,
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS cibil_checks (
      id SERIAL PRIMARY KEY,
      pan_number TEXT NOT NULL,
      applicant_name TEXT DEFAULT '',
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      score INTEGER NOT NULL,
      score_band TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'BUREAU_API_SANDBOX',
      report_json TEXT NOT NULL,
      checked_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE clients ADD COLUMN IF NOT EXISTS pan_number TEXT DEFAULT '';
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_score INTEGER DEFAULT 0;
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_band TEXT DEFAULT '';
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_report_json TEXT DEFAULT '';
    ALTER TABLE clients ADD COLUMN IF NOT EXISTS cibil_checked_at TEXT DEFAULT '';

    ALTER TABLE loans ADD COLUMN IF NOT EXISTS loan_category TEXT NOT NULL DEFAULT 'UNSECURED';
    ALTER TABLE loans ADD COLUMN IF NOT EXISTS asset_type TEXT DEFAULT 'NONE';
    ALTER TABLE loans ADD COLUMN IF NOT EXISTS property_identifier TEXT DEFAULT '';
    ALTER TABLE loans ADD COLUMN IF NOT EXISTS collateral_value NUMERIC(14, 2) NOT NULL DEFAULT 0;
    ALTER TABLE loans ADD COLUMN IF NOT EXISTS ltv_limit_percent NUMERIC(5, 2) NOT NULL DEFAULT 60;
    ALTER TABLE loans ADD COLUMN IF NOT EXISTS cibil_score_at_disbursement INTEGER DEFAULT 0;
    ALTER TABLE loans ADD COLUMN IF NOT EXISTS policy_override BOOLEAN DEFAULT FALSE;
    ALTER TABLE loans ADD COLUMN IF NOT EXISTS override_reason TEXT DEFAULT '';

    CREATE TABLE IF NOT EXISTS app_users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  const defaultSettings: Record<string, string> = {
    business_name: 'Yogeshwaran Finance & Capital',
    lender_name: 'Yogeshwaran',
    lender_phone: '+91 98765 43210',
    currency_symbol: '₹',
    currency_code: 'INR',
    upcoming_reminder_days: '7',
    cibil_min_unsecured: '650',
    unsecured_limit_excellent: '500000',
    unsecured_limit_good: '300000',
    unsecured_limit_fair: '100000',
    property_ltv_excellent: '70',
    property_ltv_good: '60',
    property_ltv_fair: '50',
    property_ltv_subprime: '40',
    other_collateral_ltv_bonus: '10',
    cibil_live_api_url: '',
    cibil_live_api_key: '',
  };

  for (const [key, value] of Object.entries(defaultSettings)) {
    await db.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      [key, value]
    );
  }

  const countRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM clients`);
  const existingClients = Number(countRes.rows[0]?.cnt ?? 0);
  const seededFlag = await db.query<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'initial_seed_done'`
  );

  if (existingClients === 0 && seededFlag.rows.length === 0) {
    await seedSamplePortfolio(db);
    await db.query(
      `INSERT INTO settings (key, value) VALUES ('initial_seed_done', 'true')
       ON CONFLICT (key) DO UPDATE SET value = 'true'`
    );
  }

  const docsSeedFlag = await db.query<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'docs_seed_done'`
  );
  if (docsSeedFlag.rows.length === 0) {
    await seedSampleDocuments(db);
    await db.query(
      `INSERT INTO settings (key, value) VALUES ('docs_seed_done', 'true')
       ON CONFLICT (key) DO UPDATE SET value = 'true'`
    );
  }

  const creditBackfillFlag = await db.query<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'credit_policy_backfill_done'`
  );
  if (creditBackfillFlag.rows.length === 0) {
    await backfillDemoCreditAndCollateral(db);
    await db.query(
      `INSERT INTO settings (key, value) VALUES ('credit_policy_backfill_done', 'true')
       ON CONFLICT (key) DO UPDATE SET value = 'true'`
    );
  }
}

export async function clearAllPortfolioData(db: PGlite): Promise<void> {
  await db.exec(`
    TRUNCATE TABLE cibil_checks RESTART IDENTITY CASCADE;
    TRUNCATE TABLE loan_documents RESTART IDENTITY CASCADE;
    TRUNCATE TABLE reminder_logs RESTART IDENTITY CASCADE;
    TRUNCATE TABLE transactions RESTART IDENTITY CASCADE;
    TRUNCATE TABLE loans RESTART IDENTITY CASCADE;
    TRUNCATE TABLE clients RESTART IDENTITY CASCADE;
  `);
  if (fs.existsSync(uploadsDir)) {
    fs.rmSync(uploadsDir, { recursive: true, force: true });
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
}

async function backfillDemoCreditAndCollateral(db: PGlite): Promise<void> {
  const demoClientPans: Array<{ code: string; pan: string }> = [
    { code: 'CLT-001', pan: 'ABCPS4412K' },
    { code: 'CLT-002', pan: 'BNMPS9981M' },
    { code: 'CLT-003', pan: 'CRLPR4821E' },
    { code: 'CLT-004', pan: 'DKLPP3029F' },
    { code: 'CLT-005', pan: 'GHJPS1190R' },
  ];

  for (const item of demoClientPans) {
    const cRes = await db.query<{ id: number; full_name: string; phone: string; cibil_score: number }>(
      `SELECT id, full_name, phone, cibil_score FROM clients WHERE code = $1`,
      [item.code]
    );
    if (cRes.rows.length > 0 && (!cRes.rows[0].cibil_score || cRes.rows[0].cibil_score === 0)) {
      const row = cRes.rows[0];
      const report = await checkCibilByPan({
        pan: item.pan,
        applicantName: row.full_name,
        phone: row.phone,
        settings: {},
      });
      await db.query(
        `UPDATE clients
         SET pan_number = $1,
             cibil_score = $2,
             cibil_band = $3,
             cibil_report_json = $4,
             cibil_checked_at = $5
         WHERE id = $6`,
        [report.pan_number, report.score, report.score_band, JSON.stringify(report), report.checked_at, row.id]
      );
      await db.query(
        `INSERT INTO cibil_checks (pan_number, applicant_name, client_id, score, score_band, source, report_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          report.pan_number,
          report.applicant_name,
          row.id,
          report.score,
          report.score_band,
          report.source,
          JSON.stringify(report),
        ]
      );
    }
  }

  // Classify demo loans into Secured (Mortgaged Property / Vehicle) & Unsecured
  await db.query(
    `UPDATE loans SET loan_category = 'UNSECURED', asset_type = 'NONE', cibil_score_at_disbursement = 792
     WHERE loan_code IN ('LN-1001', 'LN-1000')`
  );
  await db.query(
    `UPDATE loans
     SET loan_category = 'SECURED',
         asset_type = 'PROPERTY_MORTGAGE',
         property_identifier = 'PROP-CBE-GANDHIPURAM-18',
         collateral_value = 900000,
         ltv_limit_percent = 60,
         cibil_score_at_disbursement = 745,
         collateral_note = 'Registered Mortgage Deed — Commercial Shop #18, Gandhipuram (Valued Rs. 9L)'
     WHERE loan_code = 'LN-1002'`
  );
  await db.query(
    `UPDATE loans
     SET loan_category = 'SECURED',
         asset_type = 'PROPERTY_MORTGAGE',
         property_identifier = 'PROP-MDU-KKNAGAR-09',
         collateral_value = 500000,
         ltv_limit_percent = 40,
         cibil_score_at_disbursement = 638,
         collateral_note = 'Equitable Title Deed Deposit — Plot #9 KK Nagar + HDFC PDC #882104'
     WHERE loan_code = 'LN-1003'`
  );
  await db.query(
    `UPDATE loans SET loan_category = 'UNSECURED', asset_type = 'NONE', cibil_score_at_disbursement = 815
     WHERE loan_code = 'LN-1004'`
  );
  await db.query(
    `UPDATE loans
     SET loan_category = 'SECURED',
         asset_type = 'VEHICLE',
         property_identifier = 'VEH-TN30-AQ-9012',
         collateral_value = 300000,
         ltv_limit_percent = 60,
         cibil_score_at_disbursement = 712,
         collateral_note = 'Commercial Goods Carrier RC Hypothecation (TN-30-AQ-9012)'
     WHERE loan_code = 'LN-1005'`
  );
}

async function seedSampleDocuments(db: PGlite): Promise<void> {
  const ln1 = await db.query<{ id: number; client_id: number }>(
    `SELECT id, client_id FROM loans WHERE loan_code = 'LN-1001'`
  );
  const ln2 = await db.query<{ id: number; client_id: number }>(
    `SELECT id, client_id FROM loans WHERE loan_code = 'LN-1002'`
  );

  if (ln1.rows.length > 0) {
    const dir1 = path.join(uploadsDir, 'LN-1001');
    fs.mkdirSync(dir1, { recursive: true });

    const promNoteSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560" viewBox="0 0 800 560">
      <rect width="800" height="560" fill="#fcfaf2"/>
      <rect x="28" y="28" width="744" height="504" rx="8" fill="none" stroke="#334155" stroke-width="2.5"/>
      <rect x="44" y="44" width="712" height="68" rx="4" fill="#064e3b"/>
      <text x="400" y="86" font-family="Georgia, serif" font-size="24" font-weight="bold" fill="#ffffff" text-anchor="middle">DEMAND PROMISSORY NOTE (SCANNED COPY)</text>
      <text x="64" y="156" font-family="monospace" font-size="16" fill="#0f172a">Loan Ref: LN-1001   |   Date: 08 Aug 2026   |   Place: Chennai</text>
      <text x="64" y="200" font-family="Georgia, serif" font-size="20" font-weight="bold" fill="#065f46">Principal Sum: Rs. 2,50,000/- (Rupees Two Lakh Fifty Thousand Only)</text>
      <text x="64" y="248" font-family="Georgia, serif" font-size="15" fill="#1e293b">On demand, I, Karthik Subramanian, promise to pay Yogeshwaran Finance &amp; Capital</text>
      <text x="64" y="276" font-family="Georgia, serif" font-size="15" fill="#1e293b">the principal sum above with monthly interest at 2.00% per month on reducing balance</text>
      <text x="64" y="304" font-family="Georgia, serif" font-size="15" fill="#1e293b">for value received via Bank Transfer (Ref: NEFT808551).</text>
      <rect x="530" y="370" width="190" height="96" fill="#fef3c7" stroke="#b45309" stroke-width="1.5"/>
      <text x="625" y="405" font-family="monospace" font-size="12" fill="#92400e" text-anchor="middle">REVENUE STAMP</text>
      <text x="625" y="442" font-family="Georgia, serif" font-style="italic" font-size="20" fill="#1e3a8a" text-anchor="middle">K. Subramanian</text>
      <text x="64" y="430" font-family="monospace" font-size="13" fill="#475569">Witness: R. Venkatesh</text>
      <text x="64" y="456" font-family="monospace" font-size="13" fill="#475569">ID Verified: PAN ABCPS4412K</text>
    </svg>`;
    const rel1 = 'LN-1001/promissory_note_LN1001.svg';
    fs.writeFileSync(path.join(uploadsDir, rel1), promNoteSvg, 'utf8');

    const chequeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="380" viewBox="0 0 800 380">
      <rect width="800" height="380" fill="#f0fdf4"/>
      <rect x="20" y="20" width="760" height="340" rx="10" fill="#ffffff" stroke="#059669" stroke-width="2"/>
      <text x="48" y="62" font-family="sans-serif" font-size="18" font-weight="bold" fill="#064e3b">STATE BANK — ANNA NAGAR BRANCH</text>
      <text x="580" y="62" font-family="monospace" font-size="15" fill="#334155">CHEQUE #441209</text>
      <line x1="48" y1="118" x2="740" y2="118" stroke="#cbd5e1" stroke-width="1.5"/>
      <text x="48" y="110" font-family="sans-serif" font-size="15" fill="#0f172a">PAY:  Yogeshwaran Finance &amp; Capital</text>
      <rect x="540" y="148" width="200" height="44" fill="#f8fafc" stroke="#64748b"/>
      <text x="556" y="176" font-family="monospace" font-size="18" font-weight="bold" fill="#0f172a">Rs. 2,00,000/-</text>
      <text x="48" y="176" font-family="sans-serif" font-size="14" fill="#334155">RUPEES: Two Lakh Only (Security PDC for LN-1001)</text>
      <text x="560" y="280" font-family="Georgia, serif" font-style="italic" font-size="20" fill="#1e3a8a">K. Subramanian</text>
      <text x="300" y="340" font-family="monospace" font-size="15" fill="#475569">|| 441209 || 600002045 : 001982 ||</text>
    </svg>`;
    const rel2 = 'LN-1001/security_cheque_441209.svg';
    fs.writeFileSync(path.join(uploadsDir, rel2), chequeSvg, 'utf8');

    await db.query(
      `INSERT INTO loan_documents (loan_id, client_id, doc_category, title, file_name, mime_type, file_size, storage_rel_path, notes)
       VALUES
       ($1, $2, 'PROMISSORY_NOTE', 'Signed Demand Promissory Note', 'promissory_note_LN1001.svg', 'image/svg+xml', $3, $4, 'Original kept in safe locker #A2'),
       ($1, $2, 'CHEQUE', 'Security PDC Cheque #441209', 'security_cheque_441209.svg', 'image/svg+xml', $5, $6, 'Undated security cheque')`,
      [ln1.rows[0].id, ln1.rows[0].client_id, Buffer.byteLength(promNoteSvg), rel1, Buffer.byteLength(chequeSvg), rel2]
    );
  }

  if (ln2.rows.length > 0) {
    const dir2 = path.join(uploadsDir, 'LN-1002');
    fs.mkdirSync(dir2, { recursive: true });
    const agrSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
      <rect width="800" height="520" fill="#f8fafc"/>
      <rect x="24" y="24" width="752" height="472" fill="#ffffff" stroke="#475569" stroke-width="2"/>
      <rect x="24" y="24" width="752" height="84" fill="#1e293b"/>
      <text x="400" y="64" font-family="Georgia, serif" font-size="22" font-weight="bold" fill="#f8fafc" text-anchor="middle">INDIA NON-JUDICIAL STAMP AGREEMENT — Rs. 100</text>
      <text x="400" y="90" font-family="monospace" font-size="13" fill="#94a3b8" text-anchor="middle">Loan Code: LN-1002 • Borrower: Meenakshi Sundaram</text>
      <text x="56" y="160" font-family="Georgia, serif" font-size="16" fill="#0f172a">Loan Principal: Rs. 4,00,000/- @ 1.75% Monthly Interest (Reducing)</text>
      <text x="56" y="200" font-family="Georgia, serif" font-size="15" fill="#334155">Secured by 2 Post-Dated Cheques and Textile Inventory Hypothecation.</text>
      <text x="56" y="232" font-family="Georgia, serif" font-size="15" fill="#334155">Executed at Coimbatore on 28 July 2026.</text>
      <text x="520" y="410" font-family="Georgia, serif" font-style="italic" font-size="20" fill="#1e3a8a">M. Sundaram</text>
      <text x="520" y="435" font-family="monospace" font-size="12" fill="#64748b">Borrower Signature</text>
    </svg>`;
    const rel3 = 'LN-1002/stamp_paper_agreement_LN1002.svg';
    fs.writeFileSync(path.join(uploadsDir, rel3), agrSvg, 'utf8');

    await db.query(
      `INSERT INTO loan_documents (loan_id, client_id, doc_category, title, file_name, mime_type, file_size, storage_rel_path, notes)
       VALUES ($1, $2, 'AGREEMENT', 'Rs.100 Stamp Paper Loan Agreement', 'stamp_paper_agreement_LN1002.svg', 'image/svg+xml', $3, $4, 'Scanned front page with signature')`,
      [ln2.rows[0].id, ln2.rows[0].client_id, Buffer.byteLength(agrSvg), rel3]
    );
  }
}

export async function seedSamplePortfolio(db: PGlite): Promise<void> {
  await clearAllPortfolioData(db);

  // Sample clients anchored around Nov 2026 so overdue, due-today, and upcoming reminders show immediately
  const clientsData = [
    {
      code: 'CLT-001',
      full_name: 'Karthik Subramanian',
      phone: '+91 98401 22334',
      email: 'karthik.s@example.com',
      address: '42 Anna Nagar East, Chennai, TN',
      id_proof_ref: 'PAN: ABCPS4412K',
      notes: 'Hardware store owner — prompt payer, prefers UPI',
    },
    {
      code: 'CLT-002',
      full_name: 'Meenakshi Sundaram',
      phone: '+91 94442 77881',
      email: 'meenakshi.traders@example.com',
      address: '18 Cross Cut Road, Gandhipuram, Coimbatore',
      id_proof_ref: 'PAN: BNMPS9981M',
      notes: 'Textile wholesale working capital line',
    },
    {
      code: 'CLT-003',
      full_name: 'Aravind Rajendran',
      phone: '+91 97890 55112',
      email: 'aravind.r@example.com',
      address: '9 Lake View Street,KK Nagar, Madurai',
      id_proof_ref: 'Aadhaar xxxx-4821',
      notes: 'Short-term bridge loan secured with post-dated cheque',
    },
    {
      code: 'CLT-004',
      full_name: 'Priya Darshini Nair',
      phone: '+91 99625 11049',
      email: 'priya.boutique@example.com',
      address: '77 Race Course Road, Coimbatore',
      id_proof_ref: 'PAN: DKLPP3029F',
      notes: 'Boutique expansion loan — partial principal repaid already',
    },
    {
      code: 'CLT-005',
      full_name: 'Senthil Nathan V',
      phone: '+91 98422 60901',
      email: 'senthil.logistics@example.com',
      address: '115 Trichy Trunk Road, Salem',
      id_proof_ref: 'PAN: GHJPS1190R',
      notes: 'Fleet maintenance loan',
    },
  ];

  const clientIds: number[] = [];
  for (const c of clientsData) {
    const res = await db.query<{ id: number }>(
      `INSERT INTO clients (code, full_name, phone, email, address, id_proof_ref, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [c.code, c.full_name, c.phone, c.email, c.address, c.id_proof_ref, c.notes]
    );
    clientIds.push(res.rows[0].id);
  }

  // Loan 1: Karthik — Disbursed 2026-08-08, ₹2,50,000 @ 2.0%/mo REDUCING.
  // Paid Sep interest (5000) + 50,000 principal on 2026-09-08 -> Principal became 2,00,000.
  // Paid Oct interest (4000) on 2026-10-08.
  // Nov 8 (TODAY 2026-11-08) interest (4000) is DUE TODAY!
  const l1 = await db.query<{ id: number }>(
    `INSERT INTO loans (loan_code, client_id, principal_disbursed, principal_outstanding, monthly_interest_rate, interest_type, disbursement_date, due_day, maturity_date, collateral_note, status, notes)
     VALUES ('LN-1001', $1, 250000, 200000, 2.0, 'REDUCING', '2026-08-08', 8, '2027-02-08', 'Promissory Note + Cheque #441209', 'ACTIVE', 'Monthly interest due on the 8th') RETURNING id`,
    [clientIds[0]]
  );

  // Loan 2: Meenakshi — Disbursed 2026-07-28, ₹4,00,000 @ 1.75%/mo REDUCING.
  // Paid Aug (7000) & Sep (7000). Oct 28 interest (7000) is OVERDUE by 11 days!
  const l2 = await db.query<{ id: number }>(
    `INSERT INTO loans (loan_code, client_id, principal_disbursed, principal_outstanding, monthly_interest_rate, interest_type, disbursement_date, due_day, maturity_date, collateral_note, status, notes)
     VALUES ('LN-1002', $1, 400000, 400000, 1.75, 'REDUCING', '2026-07-28', 28, '2027-01-28', 'Signed Stamp Paper Agreement + 2 PDCs', 'ACTIVE', 'Seasonal inventory loan') RETURNING id`,
    [clientIds[1]]
  );

  // Loan 3: Aravind — Disbursed 2026-08-02, ₹1,50,000 @ 2.5%/mo FIXED.
  // Paid Sep (3750). Oct 2 (3750) partially paid (1750 paid), and Nov 2 (3750) unpaid -> OVERDUE ₹5,750!
  const l3 = await db.query<{ id: number }>(
    `INSERT INTO loans (loan_code, client_id, principal_disbursed, principal_outstanding, monthly_interest_rate, interest_type, disbursement_date, due_day, maturity_date, collateral_note, status, notes)
     VALUES ('LN-1003', $1, 150000, 150000, 2.5, 'FIXED', '2026-08-02', 2, '2026-12-02', 'HDFC PDC #882104', 'ACTIVE', 'Fixed monthly interest until full closure') RETURNING id`,
    [clientIds[2]]
  );

  // Loan 4: Priya — Disbursed 2026-09-12, ₹3,00,000 @ 2.0%/mo REDUCING.
  // Paid Oct 12 interest (6000) + ₹1,00,000 principal -> Principal now ₹2,00,000.
  // Next cycle due 2026-11-12 (UPCOMING in 4 days: ₹4,000)!
  const l4 = await db.query<{ id: number }>(
    `INSERT INTO loans (loan_code, client_id, principal_disbursed, principal_outstanding, monthly_interest_rate, interest_type, disbursement_date, due_day, maturity_date, collateral_note, status, notes)
     VALUES ('LN-1004', $1, 300000, 200000, 2.0, 'REDUCING', '2026-09-12', 12, '2027-03-12', 'Promissory Note', 'ACTIVE', 'Flexible principal paydown allowed anytime') RETURNING id`,
    [clientIds[3]]
  );

  // Loan 5: Senthil — Disbursed 2026-10-14, ₹1,20,000 @ 2.0%/mo REDUCING.
  // First monthly interest ₹2,400 due 2026-11-14 (UPCOMING in 6 days)!
  const l5 = await db.query<{ id: number }>(
    `INSERT INTO loans (loan_code, client_id, principal_disbursed, principal_outstanding, monthly_interest_rate, interest_type, disbursement_date, due_day, maturity_date, collateral_note, status, notes)
     VALUES ('LN-1005', $1, 120000, 120000, 2.0, 'REDUCING', '2026-10-14', 14, '2027-04-14', 'Vehicle RC Copy + Agreement', 'ACTIVE', 'Monthly interest due on 14th') RETURNING id`,
    [clientIds[4]]
  );

  // Loan 6: Karthik previous settled loan (shows closed loan history too!)
  const l6 = await db.query<{ id: number }>(
    `INSERT INTO loans (loan_code, client_id, principal_disbursed, principal_outstanding, monthly_interest_rate, interest_type, disbursement_date, due_day, maturity_date, collateral_note, status, closed_date, notes)
     VALUES ('LN-1000', $1, 100000, 0, 2.0, 'REDUCING', '2026-05-10', 10, '2026-07-10', 'Promissory Note (Returned)', 'CLOSED', '2026-07-10', 'Settled in full on maturity') RETURNING id`,
    [clientIds[0]]
  );

  const txs = [
    // Loan 6 (Closed)
    ['RCP-2026-0001', l6.rows[0].id, clientIds[0], 'DISBURSEMENT', '2026-05-10', 100000, 0, 100000, 'BANK_TRANSFER', 'NEFT882011', 100000, 'Initial loan disbursement'],
    ['RCP-2026-0002', l6.rows[0].id, clientIds[0], 'REPAYMENT', '2026-06-10', 2000, 2000, 0, 'UPI', 'UPI6102991', 100000, 'Month 1 interest'],
    ['RCP-2026-0003', l6.rows[0].id, clientIds[0], 'REPAYMENT', '2026-07-10', 102000, 2000, 100000, 'BANK_TRANSFER', 'NEFT994120', 0, 'Full principal + Month 2 interest settlement'],

    // Loan 2 (Meenakshi)
    ['RCP-2026-0004', l2.rows[0].id, clientIds[1], 'DISBURSEMENT', '2026-07-28', 400000, 0, 400000, 'BANK_TRANSFER', 'RTGS441908', 400000, 'Loan disbursed via RTGS'],
    ['RCP-2026-0005', l2.rows[0].id, clientIds[1], 'REPAYMENT', '2026-08-28', 7000, 7000, 0, 'UPI', 'UPI8284110', 400000, 'Aug monthly interest'],
    ['RCP-2026-0006', l2.rows[0].id, clientIds[1], 'REPAYMENT', '2026-09-28', 7000, 7000, 0, 'BANK_TRANSFER', 'IMPS928003', 400000, 'Sep monthly interest'],

    // Loan 3 (Aravind)
    ['RCP-2026-0007', l3.rows[0].id, clientIds[2], 'DISBURSEMENT', '2026-08-02', 150000, 0, 150000, 'BANK_TRANSFER', 'IMPS802119', 150000, 'Bridge loan disbursed'],
    ['RCP-2026-0008', l3.rows[0].id, clientIds[2], 'REPAYMENT', '2026-09-02', 3750, 3750, 0, 'CASH', 'CASH-SEP', 150000, 'Sep interest collected in cash'],
    ['RCP-2026-0009', l3.rows[0].id, clientIds[2], 'REPAYMENT', '2026-10-05', 1750, 1750, 0, 'UPI', 'UPI1005882', 150000, 'Partial Oct interest paid; balance promised with Nov'],

    // Loan 1 (Karthik Active)
    ['RCP-2026-0010', l1.rows[0].id, clientIds[0], 'DISBURSEMENT', '2026-08-08', 250000, 0, 250000, 'BANK_TRANSFER', 'NEFT808551', 250000, 'Disbursed to business current account'],
    ['RCP-2026-0011', l1.rows[0].id, clientIds[0], 'REPAYMENT', '2026-09-08', 55000, 5000, 50000, 'BANK_TRANSFER', 'IMPS908712', 200000, 'Sep interest ₹5,000 + ₹50,000 principal part-payment'],
    ['RCP-2026-0012', l1.rows[0].id, clientIds[0], 'REPAYMENT', '2026-10-08', 4000, 4000, 0, 'UPI', 'UPI1008339', 200000, 'Oct monthly interest on reduced ₹2L principal'],

    // Loan 4 (Priya)
    ['RCP-2026-0013', l4.rows[0].id, clientIds[3], 'DISBURSEMENT', '2026-09-12', 300000, 0, 300000, 'BANK_TRANSFER', 'NEFT912440', 300000, 'Boutique expansion loan'],
    ['RCP-2026-0014', l4.rows[0].id, clientIds[3], 'REPAYMENT', '2026-10-12', 106000, 6000, 100000, 'BANK_TRANSFER', 'NEFT1012889', 200000, 'Oct interest ₹6,000 + ₹1,00,000 principal return'],

    // Loan 5 (Senthil)
    ['RCP-2026-0015', l5.rows[0].id, clientIds[4], 'DISBURSEMENT', '2026-10-14', 120000, 0, 120000, 'UPI', 'UPI1014665', 120000, 'Fleet maintenance disbursement'],
  ];

  for (const t of txs) {
    await db.query(
      `INSERT INTO transactions (receipt_no, loan_id, client_id, tx_type, tx_date, total_amount, interest_component, principal_component, payment_mode, reference_no, balance_principal_after, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      t
    );
  }

  await seedSampleDocuments(db);
  await backfillDemoCreditAndCollateral(db);
}
