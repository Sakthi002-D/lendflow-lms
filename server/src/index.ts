import express from 'express';
import cors from 'cors';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Temporal } from 'temporal-polyfill';
import { getDb, clearAllPortfolioData, seedSamplePortfolio, uploadsDir } from './db.js';
import { corsOptions, ensureAdminUser, registerAuthRoutes, requireAuth } from './auth.js';
import {
  LoanRow,
  TransactionRow,
  computeLoanMetrics,
  buildLedgerForLoans,
  buildReminders,
  getTodayPlainDate,
  round2,
} from './engine.js';
import {
  CibilReport,
  EligibilityEvaluation,
  LoanCategory,
  SecurityAssetType,
  checkCibilByPan,
  enrichCibilReport,
  evaluateLoanEligibility,
  getCibilBand,
  normalizePan,
  validatePan,
} from './credit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4050);

// Behind a reverse proxy (e.g. Render), set TRUST_PROXY=1 so the login rate limit sees the real client IP.
const trustProxyHops = Number(process.env.TRUST_PROXY || 0);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) app.set('trust proxy', trustProxyHops);

app.use(cors(corsOptions()));
app.use(express.json({ limit: '35mb' }));

// Every /api route requires a Bearer token except /api/auth/login and /api/health.
app.use('/api', requireAuth);
registerAuthRoutes(app, getDb);

interface LoanDocumentRow {
  id: number;
  loan_id: number;
  client_id: number;
  doc_category: string;
  title: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  storage_rel_path?: string;
  notes: string;
  created_at: string;
}

interface ClientDbRow {
  id: number;
  code: string;
  full_name: string;
  phone: string;
  email: string;
  address: string;
  id_proof_ref: string;
  pan_number: string;
  cibil_score: number;
  cibil_band: string;
  cibil_report_json: string;
  cibil_checked_at: string;
  notes: string;
  created_at: string;
}

function extractPanFromText(rawText: string): string {
  const match = String(rawText || '').toUpperCase().match(/\b([A-Z]{5}[0-9]{4}[A-Z]{1})\b/);
  return match ? match[1] : '';
}

function safeParseCibilReport(
  rawJson?: string,
  fallback?: { pan?: string; score?: number; name?: string }
): CibilReport | null {
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Partial<CibilReport>;
      const enriched = enrichCibilReport(parsed);
      if (enriched) return enriched;
    } catch {
      // fall through to fallback
    }
  }
  if (fallback && fallback.score && fallback.score >= 300) {
    return enrichCibilReport({
      pan_number: fallback.pan || 'ABCPS4412K',
      score: fallback.score,
      applicant_name: fallback.name || 'Borrower',
    });
  }
  return null;
}

async function loadSettingsMap(): Promise<Record<string, string>> {
  const db = await getDb();
  const res = await db.query<{ key: string; value: string }>(`SELECT key, value FROM settings`);
  const settings: Record<string, string> = {};
  for (const r of res.rows) {
    settings[r.key] = r.value;
  }
  return settings;
}

async function runServerEligibilityCheck(params: {
  client_id?: number;
  pan_number?: string;
  cibil_score?: number;
  loan_category: LoanCategory;
  asset_type: SecurityAssetType;
  collateral_value: number;
  property_identifier?: string;
  requested_amount: number;
  today?: Temporal.PlainDate;
}): Promise<EligibilityEvaluation> {
  const db = await getDb();
  const settings = await loadSettingsMap();
  const today = params.today || getTodayPlainDate();
  const upcomingDays = Number(settings.upcoming_reminder_days || 7);

  let resolvedPan = normalizePan(params.pan_number || '');
  let resolvedScore = Number(params.cibil_score || 0);
  let clientExistingUnsecured = 0;
  let clientExistingSecured = 0;
  let clientHasOverdue = false;

  if (params.client_id && Number(params.client_id) > 0) {
    const cRes = await db.query<ClientDbRow>(`SELECT * FROM clients WHERE id = $1`, [Number(params.client_id)]);
    if (cRes.rows.length > 0) {
      const client = cRes.rows[0];
      if (!resolvedPan) {
        resolvedPan = normalizePan(client.pan_number || extractPanFromText(client.id_proof_ref));
      }
      if (!resolvedScore && client.cibil_score > 0) {
        resolvedScore = Number(client.cibil_score);
      }

      const activeLoansRes = await db.query<LoanRow>(
        `SELECT * FROM loans WHERE client_id = $1 AND status = 'ACTIVE'`,
        [client.id]
      );
      const txRes = await db.query<TransactionRow>(
        `SELECT * FROM transactions WHERE client_id = $1 ORDER BY tx_date ASC, id ASC`,
        [client.id]
      );
      const txsByLoan = new Map<number, TransactionRow[]>();
      for (const tx of txRes.rows) {
        const arr = txsByLoan.get(tx.loan_id) || [];
        arr.push(tx);
        txsByLoan.set(tx.loan_id, arr);
      }

      for (const l of activeLoansRes.rows) {
        const m = computeLoanMetrics(l, txsByLoan.get(l.id) || [], today, upcomingDays);
        if (m.loan_category === 'SECURED') {
          clientExistingSecured = round2(clientExistingSecured + m.principal_outstanding);
        } else {
          clientExistingUnsecured = round2(clientExistingUnsecured + m.principal_outstanding);
        }
        if (m.health_status === 'OVERDUE') {
          clientHasOverdue = true;
        }
      }
    }
  } else if (resolvedPan) {
    // Also check if a client with this PAN already exists in our book
    const matchRes = await db.query<ClientDbRow>(
      `SELECT * FROM clients WHERE UPPER(TRIM(pan_number)) = $1 LIMIT 1`,
      [resolvedPan]
    );
    if (matchRes.rows.length > 0) {
      const client = matchRes.rows[0];
      if (!resolvedScore && client.cibil_score > 0) {
        resolvedScore = Number(client.cibil_score);
      }
      const activeLoansRes = await db.query<LoanRow>(
        `SELECT * FROM loans WHERE client_id = $1 AND status = 'ACTIVE'`,
        [client.id]
      );
      for (const l of activeLoansRes.rows) {
        const prin = round2(Number(l.principal_outstanding));
        if (l.loan_category === 'SECURED') {
          clientExistingSecured = round2(clientExistingSecured + prin);
        } else {
          clientExistingUnsecured = round2(clientExistingUnsecured + prin);
        }
      }
    }
  }

  // Check if the same property/collateral identifier already has active mortgaged principal ("merged/mortgaged property limit")
  let existingMortgagedOnSameProperty = 0;
  const trimmedPropId = String(params.property_identifier || '').trim();
  if (params.loan_category === 'SECURED' && trimmedPropId) {
    const propRes = await db.query<{ sum_prin: string }>(
      `SELECT COALESCE(SUM(principal_outstanding), 0)::text AS sum_prin
       FROM loans
       WHERE status = 'ACTIVE'
         AND loan_category = 'SECURED'
         AND LOWER(TRIM(property_identifier)) = LOWER(TRIM($1))`,
      [trimmedPropId]
    );
    existingMortgagedOnSameProperty = round2(Number(propRes.rows[0]?.sum_prin || 0));
  }

  return evaluateLoanEligibility({
    pan_number: resolvedPan,
    cibil_score: resolvedScore,
    loan_category: params.loan_category === 'SECURED' ? 'SECURED' : 'UNSECURED',
    asset_type: params.asset_type || 'NONE',
    collateral_value: Number(params.collateral_value || 0),
    property_identifier: trimmedPropId,
    requested_amount: Number(params.requested_amount || 0),
    client_existing_unsecured_principal: clientExistingUnsecured,
    client_existing_secured_principal: clientExistingSecured,
    client_has_internal_overdue: clientHasOverdue,
    existing_mortgaged_on_same_property: existingMortgagedOnSameProperty,
    settings,
  });
}

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

async function generateNextCode(
  prefix: string,
  table: 'clients' | 'loans' | 'transactions',
  column: string,
  padLen: number,
  startBase = 1
): Promise<string> {
  const db = await getDb();
  const res = await db.query<{ max_id: number | null }>(`SELECT MAX(id) AS max_id FROM ${table}`);
  let seq = (res.rows[0]?.max_id ?? 0) + startBase;
  // Ensure uniqueness even if rows were imported or out-of-order
  while (true) {
    const candidate = `${prefix}${String(seq).padStart(padLen, '0')}`;
    const check = await db.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [candidate]);
    if (check.rows.length === 0) return candidate;
    seq += 1;
  }
}

async function recalculateLoanPrincipalState(loanId: number): Promise<void> {
  const db = await getDb();
  const loanRes = await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
  if (loanRes.rows.length === 0) return;

  const txRes = await db.query<TransactionRow>(
    `SELECT * FROM transactions WHERE loan_id = $1 ORDER BY tx_date ASC, id ASC`,
    [loanId]
  );

  let disbursed = 0;
  let outstanding = 0;
  let lastDate = loanRes.rows[0].disbursement_date;

  for (const tx of txRes.rows) {
    const p = Number(tx.principal_component);
    if (tx.tx_type === 'DISBURSEMENT' || tx.tx_type === 'TOP_UP') {
      disbursed = round2(disbursed + p);
      outstanding = round2(outstanding + p);
    } else if (tx.tx_type === 'REPAYMENT' || tx.tx_type === 'WAIVER') {
      outstanding = round2(Math.max(0, outstanding - p));
    }
    lastDate = tx.tx_date;
    await db.query(`UPDATE transactions SET balance_principal_after = $1 WHERE id = $2`, [
      outstanding,
      tx.id,
    ]);
  }

  const newStatus = outstanding <= 0.009 && disbursed > 0 ? 'CLOSED' : 'ACTIVE';
  const closedDate = newStatus === 'CLOSED' ? lastDate : '';

  await db.query(
    `UPDATE loans
     SET principal_disbursed = $1,
         principal_outstanding = $2,
         status = $3,
         closed_date = $4
     WHERE id = $5`,
    [disbursed, outstanding, newStatus, closedDate, loanId]
  );
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    today: getTodayPlainDate().toString(),
    lan_ips: getLanAddresses(),
  });
});

app.get('/api/bootstrap', async (req, res) => {
  try {
    const db = await getDb();
    const today = getTodayPlainDate(req.query.asOf as string | undefined);

    const settingsRes = await db.query<{ key: string; value: string }>(`SELECT key, value FROM settings`);
    const settings: Record<string, string> = {};
    for (const row of settingsRes.rows) {
      settings[row.key] = row.value;
    }

    const upcomingDays = Number(settings.upcoming_reminder_days || 7);
    const currencySymbol = settings.currency_symbol || '₹';

    const clientsRes = await db.query<ClientDbRow>(`SELECT * FROM clients ORDER BY full_name ASC`);

    const loansRes = await db.query<LoanRow>(`
      SELECT l.*, c.full_name AS client_name, c.phone AS client_phone, c.code AS client_code
      FROM loans l
      JOIN clients c ON c.id = l.client_id
      ORDER BY CASE WHEN l.status = 'ACTIVE' THEN 0 ELSE 1 END, l.disbursement_date DESC, l.id DESC
    `);

    const txRes = await db.query<TransactionRow>(`
      SELECT t.*, l.loan_code, c.full_name AS client_name, c.phone AS client_phone
      FROM transactions t
      JOIN loans l ON l.id = t.loan_id
      JOIN clients c ON c.id = t.client_id
      ORDER BY t.tx_date DESC, t.id DESC
    `);

    const logsRes = await db.query<{ reminder_key: string; status: string; snoozed_until: string }>(
      `SELECT reminder_key, status, snoozed_until FROM reminder_logs`
    );
    const logsMap = new Map<string, { status: string; snoozed_until: string }>();
    for (const r of logsRes.rows) {
      logsMap.set(r.reminder_key, { status: r.status, snoozed_until: r.snoozed_until });
    }

    const txsByLoan = new Map<number, TransactionRow[]>();
    for (const tx of txRes.rows) {
      const arr = txsByLoan.get(tx.loan_id) || [];
      arr.push(tx);
      txsByLoan.set(tx.loan_id, arr);
    }

    const docsRes = await db.query<LoanDocumentRow>(`
      SELECT id, loan_id, client_id, doc_category, title, file_name, mime_type, file_size, notes, created_at
      FROM loan_documents
      ORDER BY id DESC
    `);
    const docsByLoan = new Map<number, LoanDocumentRow[]>();
    for (const doc of docsRes.rows) {
      const arr = docsByLoan.get(doc.loan_id) || [];
      arr.push(doc);
      docsByLoan.set(doc.loan_id, arr);
    }

    const computedLoans = loansRes.rows.map((l) => {
      const metrics = computeLoanMetrics(l, txsByLoan.get(l.id) || [], today, upcomingDays);
      const loanDocs = docsByLoan.get(l.id) || [];
      return {
        ...metrics,
        documents_count: loanDocs.length,
        documents: loanDocs,
      };
    });

    const loansByClient = new Map<number, typeof computedLoans>();
    for (const cl of computedLoans) {
      const arr = loansByClient.get(cl.client_id) || [];
      arr.push(cl);
      loansByClient.set(cl.client_id, arr);
    }

    const enrichedClients = clientsRes.rows.map((c) => {
      const cLoans = loansByClient.get(c.id) || [];
      const activeLoans = cLoans.filter((l) => l.status === 'ACTIVE');
      const principalBorrowed = round2(cLoans.reduce((s, l) => s + l.principal_disbursed, 0));
      const principalOutstanding = round2(activeLoans.reduce((s, l) => s + l.principal_outstanding, 0));
      const securedPrincipalOut = round2(
        activeLoans
          .filter((l) => l.loan_category === 'SECURED')
          .reduce((s, l) => s + l.principal_outstanding, 0)
      );
      const unsecuredPrincipalOut = round2(
        activeLoans
          .filter((l) => l.loan_category !== 'SECURED')
          .reduce((s, l) => s + l.principal_outstanding, 0)
      );
      const unpaidInterest = round2(activeLoans.reduce((s, l) => s + l.accrued_interest_unpaid, 0));
      const totalOutstanding = round2(principalOutstanding + unpaidInterest);
      const totalInterestPaid = round2(cLoans.reduce((s, l) => s + l.total_interest_paid, 0));
      const hasOverdue = activeLoans.some((l) => l.health_status === 'OVERDUE' || l.health_status === 'DUE_TODAY');

      const dueDates = activeLoans
        .map((l) => l.next_due_date)
        .filter((d): d is string => Boolean(d))
        .sort();

      const resolvedPan = normalizePan(c.pan_number || extractPanFromText(c.id_proof_ref));
      const score = Number(c.cibil_score || 0);
      const band = c.cibil_band || getCibilBand(score);

      return {
        ...c,
        pan_number: resolvedPan,
        cibil_score: score,
        cibil_band: band,
        cibil_report: safeParseCibilReport(c.cibil_report_json, {
          pan: resolvedPan,
          score,
          name: c.full_name,
        }),
        active_loans_count: activeLoans.length,
        total_loans_count: cLoans.length,
        principal_borrowed: principalBorrowed,
        principal_outstanding: principalOutstanding,
        secured_principal_outstanding: securedPrincipalOut,
        unsecured_principal_outstanding: unsecuredPrincipalOut,
        unpaid_interest: unpaidInterest,
        total_outstanding: totalOutstanding,
        total_interest_paid: totalInterestPaid,
        next_due_date: dueDates[0] || null,
        has_overdue: hasOverdue,
      };
    });

    const allReminders = buildReminders(computedLoans, logsMap, today, upcomingDays, currencySymbol);
    const activeReminders = allReminders.filter((r) => r.log_status !== 'DISMISSED');

    const activeLoans = computedLoans.filter((l) => l.status === 'ACTIVE');
    const activeSecuredLoans = activeLoans.filter((l) => l.loan_category === 'SECURED');
    const activeUnsecuredLoans = activeLoans.filter((l) => l.loan_category !== 'SECURED');

    const totalPrincipalDisbursedAllTime = round2(
      computedLoans.reduce((s, l) => s + l.principal_disbursed, 0)
    );
    const totalPrincipalOutstanding = round2(
      activeLoans.reduce((s, l) => s + l.principal_outstanding, 0)
    );
    const securedPrincipalOutstanding = round2(
      activeSecuredLoans.reduce((s, l) => s + l.principal_outstanding, 0)
    );
    const unsecuredPrincipalOutstanding = round2(
      activeUnsecuredLoans.reduce((s, l) => s + l.principal_outstanding, 0)
    );

    // Avoid double-counting collateral value when multiple loans are mortgaged against the same property_identifier
    const propCollateralMap = new Map<string, { property_identifier: string; asset_type: string; collateral_value: number; mortgaged_principal: number; loans_count: number; collateral_note: string }>();
    let unkeyedCollateralSum = 0;
    for (const sl of activeSecuredLoans) {
      const key = sl.property_identifier ? sl.property_identifier.trim().toUpperCase() : '';
      if (key) {
        const existing = propCollateralMap.get(key);
        if (existing) {
          existing.collateral_value = Math.max(existing.collateral_value, sl.collateral_value);
          existing.mortgaged_principal = round2(existing.mortgaged_principal + sl.principal_outstanding);
          existing.loans_count += 1;
        } else {
          propCollateralMap.set(key, {
            property_identifier: sl.property_identifier.trim(),
            asset_type: sl.asset_type,
            collateral_value: sl.collateral_value,
            mortgaged_principal: sl.principal_outstanding,
            loans_count: 1,
            collateral_note: sl.collateral_note,
          });
        }
      } else {
        unkeyedCollateralSum = round2(unkeyedCollateralSum + sl.collateral_value);
      }
    }
    const totalCollateralValue = round2(
      unkeyedCollateralSum + Array.from(propCollateralMap.values()).reduce((s, p) => s + p.collateral_value, 0)
    );

    const totalUnpaidInterest = round2(
      activeLoans.reduce((s, l) => s + l.accrued_interest_unpaid, 0)
    );
    const totalInterestEarned = round2(
      computedLoans.reduce((s, l) => s + l.total_interest_paid, 0)
    );
    const monthlyExpectedRunRate = round2(
      activeLoans.reduce((s, l) => {
        const basis = l.interest_type === 'FIXED' ? l.principal_disbursed : l.principal_outstanding;
        return s + basis * (l.monthly_interest_rate / 100);
      }, 0)
    );

    const cibilChecksRes = await db.query<{
      id: number;
      pan_number: string;
      applicant_name: string;
      client_id: number | null;
      score: number;
      score_band: string;
      source: string;
      report_json: string;
      checked_at: string;
    }>(`SELECT * FROM cibil_checks ORDER BY id DESC LIMIT 15`);

    const recentCibilChecks = cibilChecksRes.rows.map((r) => ({
      id: r.id,
      pan_number: r.pan_number,
      applicant_name: r.applicant_name,
      client_id: r.client_id,
      score: r.score,
      score_band: r.score_band,
      source: r.source,
      checked_at: r.checked_at,
      report: safeParseCibilReport(r.report_json, {
        pan: r.pan_number,
        score: Number(r.score || 0),
        name: r.applicant_name,
      }),
    }));

    const lanIps = getLanAddresses();

    res.json({
      today: today.toString(),
      settings,
      lan_urls: lanIps.map((ip) => ({
        ip,
        dev_web_url: `http://${ip}:5180`,
        api_url: `http://${ip}:${PORT}`,
      })),
      portfolio_kpis: {
        active_loans_count: activeLoans.length,
        closed_loans_count: computedLoans.length - activeLoans.length,
        active_clients_count: enrichedClients.filter((c) => c.active_loans_count > 0).length,
        total_clients_count: enrichedClients.length,
        total_principal_disbursed_all_time: totalPrincipalDisbursedAllTime,
        total_principal_outstanding: totalPrincipalOutstanding,
        secured_principal_outstanding: securedPrincipalOutstanding,
        unsecured_principal_outstanding: unsecuredPrincipalOutstanding,
        secured_loans_count: activeSecuredLoans.length,
        unsecured_loans_count: activeUnsecuredLoans.length,
        total_collateral_value: totalCollateralValue,
        total_unpaid_interest: totalUnpaidInterest,
        total_receivable: round2(totalPrincipalOutstanding + totalUnpaidInterest),
        total_interest_earned: totalInterestEarned,
        monthly_expected_interest_run_rate: monthlyExpectedRunRate,
        overdue_count: activeReminders.filter((r) => r.category === 'OVERDUE').length,
        due_today_count: activeReminders.filter((r) => r.category === 'DUE_TODAY').length,
        upcoming_count: activeReminders.filter((r) => r.category === 'UPCOMING').length,
        unread_reminders_count: activeReminders.filter((r) => r.log_status === 'UNREAD').length,
      },
      clients: enrichedClients,
      loans: computedLoans,
      transactions: txRes.rows.map((t) => ({
        ...t,
        total_amount: round2(Number(t.total_amount)),
        interest_component: round2(Number(t.interest_component)),
        principal_component: round2(Number(t.principal_component)),
        balance_principal_after: round2(Number(t.balance_principal_after)),
      })),
      reminders: activeReminders,
      recent_cibil_checks: recentCibilChecks,
      mortgaged_properties: Array.from(propCollateralMap.values()),
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: 'Failed to load portfolio data' });
  }
});

app.get('/api/clients/:id/ledger', async (req, res) => {
  try {
    const clientId = Number(req.params.id);
    const db = await getDb();
    const today = getTodayPlainDate(req.query.asOf as string | undefined);

    const clientRes = await db.query(`SELECT * FROM clients WHERE id = $1`, [clientId]);
    if (clientRes.rows.length === 0) {
      res.status(404).json({ error: 'Client not found' });
      return;
    }

    const loansRes = await db.query<LoanRow>(
      `SELECT l.*, c.full_name AS client_name, c.phone AS client_phone, c.code AS client_code
       FROM loans l JOIN clients c ON c.id = l.client_id
       WHERE l.client_id = $1 ORDER BY l.disbursement_date ASC, l.id ASC`,
      [clientId]
    );

    const txRes = await db.query<TransactionRow>(
      `SELECT t.*, l.loan_code, c.full_name AS client_name, c.phone AS client_phone
       FROM transactions t
       JOIN loans l ON l.id = t.loan_id
       JOIN clients c ON c.id = t.client_id
       WHERE t.client_id = $1
       ORDER BY t.tx_date ASC, t.id ASC`,
      [clientId]
    );

    const txsByLoan = new Map<number, TransactionRow[]>();
    for (const tx of txRes.rows) {
      const arr = txsByLoan.get(tx.loan_id) || [];
      arr.push(tx);
      txsByLoan.set(tx.loan_id, arr);
    }

    const docsRes = await db.query<LoanDocumentRow>(
      `SELECT id, loan_id, client_id, doc_category, title, file_name, mime_type, file_size, notes, created_at
       FROM loan_documents
       WHERE client_id = $1
       ORDER BY id DESC`,
      [clientId]
    );
    const docsByLoan = new Map<number, LoanDocumentRow[]>();
    for (const doc of docsRes.rows) {
      const arr = docsByLoan.get(doc.loan_id) || [];
      arr.push(doc);
      docsByLoan.set(doc.loan_id, arr);
    }

    const computedLoans = loansRes.rows.map((l) => {
      const metrics = computeLoanMetrics(l, txsByLoan.get(l.id) || [], today, 7);
      const loanDocs = docsByLoan.get(l.id) || [];
      return {
        ...metrics,
        documents_count: loanDocs.length,
        documents: loanDocs,
      };
    });

    const ledger = buildLedgerForLoans(computedLoans, txRes.rows, today);
    const rawClient = clientRes.rows[0] as ClientDbRow;
    const resolvedPan = normalizePan(rawClient.pan_number || extractPanFromText(rawClient.id_proof_ref));
    const score = Number(rawClient.cibil_score || 0);

    res.json({
      client: {
        ...rawClient,
        pan_number: resolvedPan,
        cibil_score: score,
        cibil_band: rawClient.cibil_band || getCibilBand(score),
        cibil_report: safeParseCibilReport(rawClient.cibil_report_json, {
          pan: resolvedPan,
          score,
          name: rawClient.full_name,
        }),
      },
      loans: computedLoans,
      ledger,
    });
  } catch (err) {
    console.error('Client ledger error:', err);
    res.status(500).json({ error: 'Failed to build client ledger' });
  }
});

app.post('/api/clients', async (req, res) => {
  try {
    const {
      full_name,
      phone,
      email = '',
      address = '',
      pan_number = '',
      id_proof_ref = '',
      notes = '',
    } = req.body;
    if (!full_name?.trim() || !phone?.trim()) {
      res.status(400).json({ error: 'Client full name and phone number are required.' });
      return;
    }

    const candidatePan = normalizePan(pan_number) || extractPanFromText(id_proof_ref);
    if (pan_number && String(pan_number).trim() && !validatePan(pan_number).valid) {
      res.status(400).json({ error: validatePan(pan_number).error });
      return;
    }

    const db = await getDb();
    const code = await generateNextCode('CLT-', 'clients', 'code', 3, 1);
    const result = await db.query(
      `INSERT INTO clients (code, full_name, phone, email, address, pan_number, id_proof_ref, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        code,
        full_name.trim(),
        phone.trim(),
        email.trim(),
        address.trim(),
        candidatePan,
        id_proof_ref.trim() || (candidatePan ? `PAN: ${candidatePan}` : ''),
        notes.trim(),
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create client error:', err);
    res.status(500).json({ error: 'Failed to create client' });
  }
});

app.put('/api/clients/:id', async (req, res) => {
  try {
    const clientId = Number(req.params.id);
    const {
      full_name,
      phone,
      email = '',
      address = '',
      pan_number = '',
      id_proof_ref = '',
      notes = '',
    } = req.body;
    if (!full_name?.trim() || !phone?.trim()) {
      res.status(400).json({ error: 'Client full name and phone number are required.' });
      return;
    }
    if (pan_number && String(pan_number).trim() && !validatePan(pan_number).valid) {
      res.status(400).json({ error: validatePan(pan_number).error });
      return;
    }

    const db = await getDb();
    const existingRes = await db.query<ClientDbRow>(`SELECT * FROM clients WHERE id = $1`, [clientId]);
    if (existingRes.rows.length === 0) {
      res.status(404).json({ error: 'Client not found' });
      return;
    }
    const prev = existingRes.rows[0];
    const resolvedPan =
      normalizePan(pan_number) || extractPanFromText(id_proof_ref) || normalizePan(prev.pan_number);
    const panChanged = resolvedPan !== normalizePan(prev.pan_number);

    const result = await db.query(
      `UPDATE clients
       SET full_name = $1,
           phone = $2,
           email = $3,
           address = $4,
           pan_number = $5,
           id_proof_ref = $6,
           notes = $7,
           cibil_score = CASE WHEN $8 THEN 0 ELSE cibil_score END,
           cibil_band = CASE WHEN $8 THEN '' ELSE cibil_band END,
           cibil_report_json = CASE WHEN $8 THEN '' ELSE cibil_report_json END,
           cibil_checked_at = CASE WHEN $8 THEN '' ELSE cibil_checked_at END
       WHERE id = $9 RETURNING *`,
      [
        full_name.trim(),
        phone.trim(),
        email.trim(),
        address.trim(),
        resolvedPan,
        id_proof_ref.trim(),
        notes.trim(),
        panChanged,
        clientId,
      ]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update client error:', err);
    res.status(500).json({ error: 'Failed to update client' });
  }
});

// ==================== CIBIL BUREAU CHECK API (BY PAN) ====================
app.post('/api/cibil/check', async (req, res) => {
  try {
    const {
      pan_number,
      client_id,
      applicant_name = '',
      phone = '',
      manual_override_score,
    } = req.body;

    const panValidation = validatePan(pan_number);
    if (!panValidation.valid) {
      res.status(400).json({ error: panValidation.error || 'Valid 10-character PAN is required.' });
      return;
    }

    const db = await getDb();
    const settings = await loadSettingsMap();

    let resolvedClientId: number | null = client_id ? Number(client_id) : null;
    let resolvedName = String(applicant_name || '').trim();
    let resolvedPhone = String(phone || '').trim();

    if (resolvedClientId) {
      const cRes = await db.query<ClientDbRow>(`SELECT * FROM clients WHERE id = $1`, [resolvedClientId]);
      if (cRes.rows.length > 0) {
        resolvedName = resolvedName || cRes.rows[0].full_name;
        resolvedPhone = resolvedPhone || cRes.rows[0].phone;
      } else {
        resolvedClientId = null;
      }
    } else {
      const matchRes = await db.query<ClientDbRow>(
        `SELECT * FROM clients WHERE UPPER(TRIM(pan_number)) = $1 LIMIT 1`,
        [panValidation.normalized]
      );
      if (matchRes.rows.length > 0) {
        resolvedClientId = matchRes.rows[0].id;
        resolvedName = resolvedName || matchRes.rows[0].full_name;
        resolvedPhone = resolvedPhone || matchRes.rows[0].phone;
      }
    }

    const parsedOverride =
      manual_override_score !== undefined && manual_override_score !== '' && manual_override_score !== null
        ? Number(manual_override_score)
        : undefined;

    const report = await checkCibilByPan({
      pan: panValidation.normalized,
      applicantName: resolvedName,
      phone: resolvedPhone,
      manualOverrideScore: parsedOverride,
      settings,
    });

    await db.query(
      `INSERT INTO cibil_checks (pan_number, applicant_name, client_id, score, score_band, source, report_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        report.pan_number,
        report.applicant_name,
        resolvedClientId,
        report.score,
        report.score_band,
        report.source,
        JSON.stringify(report),
      ]
    );

    if (resolvedClientId) {
      await db.query(
        `UPDATE clients
         SET pan_number = $1,
             cibil_score = $2,
             cibil_band = $3,
             cibil_report_json = $4,
             cibil_checked_at = $5,
             id_proof_ref = CASE
               WHEN id_proof_ref = '' THEN $6
               ELSE id_proof_ref
             END
         WHERE id = $7`,
        [
          report.pan_number,
          report.score,
          report.score_band,
          JSON.stringify(report),
          report.checked_at,
          `PAN: ${report.pan_number}`,
          resolvedClientId,
        ]
      );
    }

    res.json({
      report,
      updated_client_id: resolvedClientId,
    });
  } catch (err: any) {
    console.error('CIBIL check error:', err);
    res.status(400).json({ error: err?.message || 'Failed to check CIBIL score' });
  }
});

// ==================== PRE-DISBURSEMENT ELIGIBILITY CHECKER API ====================
app.post('/api/loans/check-eligibility', async (req, res) => {
  try {
    const {
      client_id,
      pan_number = '',
      cibil_score = 0,
      loan_category = 'UNSECURED',
      asset_type = 'NONE',
      collateral_value = 0,
      property_identifier = '',
      requested_amount = 0,
    } = req.body;

    const evaluation = await runServerEligibilityCheck({
      client_id: client_id ? Number(client_id) : undefined,
      pan_number: String(pan_number || ''),
      cibil_score: Number(cibil_score || 0),
      loan_category: loan_category === 'SECURED' ? 'SECURED' : 'UNSECURED',
      asset_type: (asset_type || 'NONE') as SecurityAssetType,
      collateral_value: Number(collateral_value || 0),
      property_identifier: String(property_identifier || ''),
      requested_amount: Number(requested_amount || 0),
    });

    res.json(evaluation);
  } catch (err: any) {
    console.error('Check eligibility error:', err);
    res.status(500).json({ error: err?.message || 'Failed to evaluate loan eligibility' });
  }
});

app.delete('/api/clients/:id', async (req, res) => {
  try {
    const clientId = Number(req.params.id);
    const db = await getDb();
    const docsRes = await db.query<LoanDocumentRow>(
      `SELECT storage_rel_path FROM loan_documents WHERE client_id = $1`,
      [clientId]
    );
    for (const d of docsRes.rows) {
      if (d.storage_rel_path) {
        const abs = path.resolve(uploadsDir, d.storage_rel_path);
        if (abs.startsWith(uploadsDir) && fs.existsSync(abs)) {
          fs.unlinkSync(abs);
        }
      }
    }
    await db.query(`DELETE FROM clients WHERE id = $1`, [clientId]);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete client error:', err);
    res.status(500).json({ error: 'Failed to delete client' });
  }
});

app.post('/api/loans', async (req, res) => {
  try {
    const {
      client_id,
      principal_disbursed,
      monthly_interest_rate,
      interest_type = 'REDUCING',
      disbursement_date,
      due_day,
      maturity_date = '',
      loan_category = 'UNSECURED',
      asset_type = 'NONE',
      property_identifier = '',
      collateral_value = 0,
      collateral_note = '',
      payment_mode = 'BANK_TRANSFER',
      reference_no = '',
      notes = '',
      policy_override = false,
      override_reason = '',
    } = req.body;

    const principal = round2(Number(principal_disbursed));
    const rate = Number(monthly_interest_rate);
    const resolvedCategory: LoanCategory = loan_category === 'SECURED' ? 'SECURED' : 'UNSECURED';
    const resolvedAssetType: SecurityAssetType =
      resolvedCategory === 'SECURED'
        ? asset_type && asset_type !== 'NONE'
          ? (asset_type as SecurityAssetType)
          : 'PROPERTY_MORTGAGE'
        : 'NONE';
    const resolvedCollateralVal =
      resolvedCategory === 'SECURED' ? round2(Math.max(0, Number(collateral_value || 0))) : 0;
    const resolvedPropId = resolvedCategory === 'SECURED' ? String(property_identifier || '').trim() : '';

    if (!client_id || !(principal > 0) || !(rate >= 0) || !disbursement_date) {
      res.status(400).json({
        error: 'Valid client, principal amount, monthly interest rate, and disbursement date are required.',
      });
      return;
    }

    // Run Pre-Disbursement Underwriting & Credit Policy Gate
    const eligibility = await runServerEligibilityCheck({
      client_id: Number(client_id),
      loan_category: resolvedCategory,
      asset_type: resolvedAssetType,
      collateral_value: resolvedCollateralVal,
      property_identifier: resolvedPropId,
      requested_amount: principal,
    });

    if (!eligibility.eligible && !policy_override) {
      res.status(400).json({
        error: eligibility.summary_message,
        eligibility,
      });
      return;
    }

    const parsedDisb = Temporal.PlainDate.from(disbursement_date);
    const resolvedDueDay = due_day ? Math.min(Math.max(Number(due_day), 1), 31) : parsedDisb.day;

    const db = await getDb();
    const loanCode = await generateNextCode('LN-', 'loans', 'loan_code', 4, 1001);
    const receiptNo = await generateNextCode(`RCP-${parsedDisb.year}-`, 'transactions', 'receipt_no', 4, 1);

    const loanInsert = await db.query<LoanRow>(
      `INSERT INTO loans (
        loan_code, client_id, principal_disbursed, principal_outstanding,
        monthly_interest_rate, interest_type, disbursement_date, due_day,
        maturity_date, collateral_note, loan_category, asset_type,
        property_identifier, collateral_value, ltv_limit_percent,
        cibil_score_at_disbursement, policy_override, override_reason,
        status, notes
      ) VALUES (
        $1, $2, $3, $3,
        $4, $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14,
        $15, $16, $17,
        'ACTIVE', $18
      ) RETURNING *`,
      [
        loanCode,
        Number(client_id),
        principal,
        rate,
        interest_type === 'FIXED' ? 'FIXED' : 'REDUCING',
        parsedDisb.toString(),
        resolvedDueDay,
        maturity_date || '',
        collateral_note.trim(),
        resolvedCategory,
        resolvedAssetType,
        resolvedPropId,
        resolvedCollateralVal,
        eligibility.max_allowed_ltv_pct || 0,
        eligibility.cibil_score || 0,
        Boolean(!eligibility.eligible && policy_override),
        !eligibility.eligible && policy_override
          ? String(override_reason || 'Approved by lender policy exception').trim()
          : '',
        notes.trim(),
      ]
    );

    const loan = loanInsert.rows[0];

    await db.query(
      `INSERT INTO transactions (
        receipt_no, loan_id, client_id, tx_type, tx_date,
        total_amount, interest_component, principal_component,
        payment_mode, reference_no, balance_principal_after, notes
      ) VALUES ($1, $2, $3, 'DISBURSEMENT', $4, $5, 0, $5, $6, $7, $5, $8)`,
      [
        receiptNo,
        loan.id,
        Number(client_id),
        parsedDisb.toString(),
        principal,
        payment_mode,
        reference_no.trim(),
        notes.trim() || 'Initial loan disbursement',
      ]
    );

    res.status(201).json(loan);
  } catch (err) {
    console.error('Create loan error:', err);
    res.status(500).json({ error: 'Failed to create loan' });
  }
});

app.post('/api/loans/:id/payment', async (req, res) => {
  try {
    const loanId = Number(req.params.id);
    const {
      tx_date,
      interest_component = 0,
      principal_component = 0,
      tx_type = 'REPAYMENT',
      payment_mode = 'UPI',
      reference_no = '',
      notes = '',
      close_loan = false,
    } = req.body;

    const intAmt = round2(Math.max(0, Number(interest_component)));
    const prinAmt = round2(Math.max(0, Number(principal_component)));
    const totalAmt = round2(intAmt + prinAmt);

    if (totalAmt <= 0 || !tx_date) {
      res.status(400).json({ error: 'Payment date and a positive interest or principal amount are required.' });
      return;
    }

    const db = await getDb();
    const loanRes = await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
    if (loanRes.rows.length === 0) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    const loan = loanRes.rows[0];

    const currentPrincipal = round2(Number(loan.principal_outstanding));
    if (prinAmt > currentPrincipal + 0.01) {
      res.status(400).json({
        error: `Principal repayment (${prinAmt}) cannot exceed current outstanding principal (${currentPrincipal}).`,
      });
      return;
    }

    const parsedDate = Temporal.PlainDate.from(tx_date);
    const receiptNo = await generateNextCode(`RCP-${parsedDate.year}-`, 'transactions', 'receipt_no', 4, 1);
    const newPrincipal = round2(Math.max(0, currentPrincipal - prinAmt));

    const txInsert = await db.query(
      `INSERT INTO transactions (
        receipt_no, loan_id, client_id, tx_type, tx_date,
        total_amount, interest_component, principal_component,
        payment_mode, reference_no, balance_principal_after, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [
        receiptNo,
        loanId,
        loan.client_id,
        tx_type === 'WAIVER' ? 'WAIVER' : 'REPAYMENT',
        parsedDate.toString(),
        totalAmt,
        intAmt,
        prinAmt,
        payment_mode,
        reference_no.trim(),
        newPrincipal,
        notes.trim(),
      ]
    );

    const shouldClose = close_loan || newPrincipal <= 0.009;
    await db.query(
      `UPDATE loans
       SET principal_outstanding = $1,
           status = $2,
           closed_date = $3
       WHERE id = $4`,
      [
        newPrincipal,
        shouldClose ? 'CLOSED' : 'ACTIVE',
        shouldClose ? parsedDate.toString() : '',
        loanId,
      ]
    );

    res.status(201).json(txInsert.rows[0]);
  } catch (err) {
    console.error('Record payment error:', err);
    res.status(500).json({ error: 'Failed to record payment' });
  }
});

app.post('/api/loans/:id/topup', async (req, res) => {
  try {
    const loanId = Number(req.params.id);
    const { tx_date, amount, payment_mode = 'BANK_TRANSFER', reference_no = '', notes = '' } = req.body;
    const topupAmt = round2(Number(amount));

    if (!(topupAmt > 0) || !tx_date) {
      res.status(400).json({ error: 'Valid top-up amount and date are required.' });
      return;
    }

    const db = await getDb();
    const loanRes = await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
    if (loanRes.rows.length === 0) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    const loan = loanRes.rows[0];
    const parsedDate = Temporal.PlainDate.from(tx_date);
    const receiptNo = await generateNextCode(`RCP-${parsedDate.year}-`, 'transactions', 'receipt_no', 4, 1);

    const newDisbursed = round2(Number(loan.principal_disbursed) + topupAmt);
    const newOutstanding = round2(Number(loan.principal_outstanding) + topupAmt);

    const txInsert = await db.query(
      `INSERT INTO transactions (
        receipt_no, loan_id, client_id, tx_type, tx_date,
        total_amount, interest_component, principal_component,
        payment_mode, reference_no, balance_principal_after, notes
      ) VALUES ($1, $2, $3, 'TOP_UP', $4, $5, 0, $5, $6, $7, $8, $9) RETURNING *`,
      [
        receiptNo,
        loanId,
        loan.client_id,
        parsedDate.toString(),
        topupAmt,
        payment_mode,
        reference_no.trim(),
        newOutstanding,
        notes.trim() || 'Additional principal top-up',
      ]
    );

    await db.query(
      `UPDATE loans
       SET principal_disbursed = $1,
           principal_outstanding = $2,
           status = 'ACTIVE',
           closed_date = ''
       WHERE id = $3`,
      [newDisbursed, newOutstanding, loanId]
    );

    res.status(201).json(txInsert.rows[0]);
  } catch (err) {
    console.error('Top-up error:', err);
    res.status(500).json({ error: 'Failed to record top-up' });
  }
});

app.delete('/api/transactions/:id', async (req, res) => {
  try {
    const txId = Number(req.params.id);
    const db = await getDb();
    const txRes = await db.query<TransactionRow>(`SELECT * FROM transactions WHERE id = $1`, [txId]);
    if (txRes.rows.length === 0) {
      res.status(404).json({ error: 'Transaction not found' });
      return;
    }
    const tx = txRes.rows[0];
    if (tx.tx_type === 'DISBURSEMENT') {
      res.status(400).json({ error: 'Initial loan disbursement cannot be deleted individually; delete the loan instead.' });
      return;
    }

    await db.query(`DELETE FROM transactions WHERE id = $1`, [txId]);
    await recalculateLoanPrincipalState(tx.loan_id);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete transaction error:', err);
    res.status(500).json({ error: 'Failed to delete transaction' });
  }
});

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'image/svg+xml',
]);

app.get('/api/loans/:id/documents', async (req, res) => {
  try {
    const loanId = Number(req.params.id);
    const db = await getDb();
    const docs = await db.query<LoanDocumentRow>(
      `SELECT id, loan_id, client_id, doc_category, title, file_name, mime_type, file_size, notes, created_at
       FROM loan_documents
       WHERE loan_id = $1
       ORDER BY id DESC`,
      [loanId]
    );
    res.json(docs.rows);
  } catch (err) {
    console.error('List loan documents error:', err);
    res.status(500).json({ error: 'Failed to load scanned documents' });
  }
});

app.post('/api/loans/:id/documents', async (req, res) => {
  try {
    const loanId = Number(req.params.id);
    const {
      doc_category = 'PROMISSORY_NOTE',
      title = '',
      file_name = 'scan.jpg',
      mime_type = 'image/jpeg',
      data_base64 = '',
      notes = '',
    } = req.body;

    if (!data_base64 || typeof data_base64 !== 'string') {
      res.status(400).json({ error: 'Scanned document file payload is required.' });
      return;
    }

    const normalizedMime = String(mime_type).toLowerCase();
    if (!ALLOWED_DOC_MIMES.has(normalizedMime)) {
      res.status(400).json({
        error: 'Unsupported file format. Please upload a PDF or image scan (JPG, PNG, WebP, HEIC).',
      });
      return;
    }

    const db = await getDb();
    const loanRes = await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
    if (loanRes.rows.length === 0) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    const loan = loanRes.rows[0];

    // Strip optional data URL prefix ("data:image/jpeg;base64,...")
    const rawBase64 = data_base64.includes(',') ? data_base64.split(',')[1] : data_base64;
    const fileBuffer = Buffer.from(rawBase64, 'base64');

    if (fileBuffer.byteLength === 0) {
      res.status(400).json({ error: 'Uploaded scan file is empty.' });
      return;
    }
    if (fileBuffer.byteLength > 25 * 1024 * 1024) {
      res.status(400).json({ error: 'Each scanned document must be 25 MB or smaller.' });
      return;
    }

    const safeFileName = path
      .basename(String(file_name || 'scan'))
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(-90);
    const safeLoanFolder = loan.loan_code.replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetFolder = path.join(uploadsDir, safeLoanFolder);
    fs.mkdirSync(targetFolder, { recursive: true });

    const storedName = `${Date.now()}_${safeFileName}`;
    const relPath = `${safeLoanFolder}/${storedName}`;
    fs.writeFileSync(path.join(uploadsDir, relPath), fileBuffer);

    const resolvedTitle = String(title || '').trim() || safeFileName;
    const inserted = await db.query<LoanDocumentRow>(
      `INSERT INTO loan_documents (
        loan_id, client_id, doc_category, title, file_name, mime_type, file_size, storage_rel_path, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING id, loan_id, client_id, doc_category, title, file_name, mime_type, file_size, notes, created_at`,
      [
        loanId,
        loan.client_id,
        String(doc_category || 'OTHER').toUpperCase(),
        resolvedTitle,
        safeFileName,
        normalizedMime,
        fileBuffer.byteLength,
        relPath,
        String(notes || '').trim(),
      ]
    );

    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    console.error('Upload loan document error:', err);
    res.status(500).json({ error: 'Failed to store scanned document' });
  }
});

app.get('/api/documents/:docId/file', async (req, res) => {
  try {
    const docId = Number(req.params.docId);
    const db = await getDb();
    const docRes = await db.query<LoanDocumentRow>(
      `SELECT * FROM loan_documents WHERE id = $1`,
      [docId]
    );
    if (docRes.rows.length === 0 || !docRes.rows[0].storage_rel_path) {
      res.status(404).json({ error: 'Scanned document not found' });
      return;
    }

    const doc = docRes.rows[0];
    const absPath = path.resolve(uploadsDir, doc.storage_rel_path!);
    if (!absPath.startsWith(uploadsDir) || !fs.existsSync(absPath)) {
      res.status(404).json({ error: 'Document file missing on disk' });
      return;
    }

    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${doc.file_name.replace(/"/g, '')}"`
    );
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; sandbox"
    );
    fs.createReadStream(absPath).pipe(res);
  } catch (err) {
    console.error('Stream document error:', err);
    res.status(500).json({ error: 'Failed to stream scanned document' });
  }
});

app.delete('/api/documents/:docId', async (req, res) => {
  try {
    const docId = Number(req.params.docId);
    const db = await getDb();
    const docRes = await db.query<LoanDocumentRow>(
      `SELECT * FROM loan_documents WHERE id = $1`,
      [docId]
    );
    if (docRes.rows.length === 0) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }

    const rel = docRes.rows[0].storage_rel_path;
    if (rel) {
      const absPath = path.resolve(uploadsDir, rel);
      if (absPath.startsWith(uploadsDir) && fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    }

    await db.query(`DELETE FROM loan_documents WHERE id = $1`, [docId]);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete document error:', err);
    res.status(500).json({ error: 'Failed to delete scanned document' });
  }
});

app.delete('/api/loans/:id', async (req, res) => {
  try {
    const loanId = Number(req.params.id);
    const db = await getDb();
    const docsRes = await db.query<LoanDocumentRow>(
      `SELECT storage_rel_path FROM loan_documents WHERE loan_id = $1`,
      [loanId]
    );
    for (const d of docsRes.rows) {
      if (d.storage_rel_path) {
        const abs = path.resolve(uploadsDir, d.storage_rel_path);
        if (abs.startsWith(uploadsDir) && fs.existsSync(abs)) {
          fs.unlinkSync(abs);
        }
      }
    }
    await db.query(`DELETE FROM loans WHERE id = $1`, [loanId]);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete loan error:', err);
    res.status(500).json({ error: 'Failed to delete loan' });
  }
});

app.post('/api/reminders/action', async (req, res) => {
  try {
    const { reminder_key, keys, action, snooze_days = 3 } = req.body;
    const db = await getDb();
    const today = getTodayPlainDate();

    if (action === 'MARK_ALL_READ' && Array.isArray(keys)) {
      for (const k of keys) {
        await db.query(
          `INSERT INTO reminder_logs (reminder_key, status, snoozed_until, updated_at)
           VALUES ($1, 'READ', '', NOW())
           ON CONFLICT (reminder_key) DO UPDATE SET status = 'READ', snoozed_until = '', updated_at = NOW()`,
          [k]
        );
      }
      res.json({ ok: true });
      return;
    }

    if (!reminder_key) {
      res.status(400).json({ error: 'reminder_key is required' });
      return;
    }

    let status = 'READ';
    let snoozedUntil = '';
    if (action === 'SNOOZE') {
      status = 'SNOOZED';
      snoozedUntil = today.add({ days: Number(snooze_days) || 3 }).toString();
    } else if (action === 'DISMISS') {
      status = 'DISMISSED';
    } else if (action === 'UNREAD') {
      await db.query(`DELETE FROM reminder_logs WHERE reminder_key = $1`, [reminder_key]);
      res.json({ ok: true });
      return;
    }

    await db.query(
      `INSERT INTO reminder_logs (reminder_key, status, snoozed_until, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (reminder_key) DO UPDATE
       SET status = EXCLUDED.status, snoozed_until = EXCLUDED.snoozed_until, updated_at = NOW()`,
      [reminder_key, status, snoozedUntil]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('Reminder action error:', err);
    res.status(500).json({ error: 'Failed to update reminder' });
  }
});

app.put('/api/settings', async (req, res) => {
  try {
    const updates = req.body as Record<string, string>;
    const db = await getDb();
    const allowedKeys = [
      'business_name',
      'lender_name',
      'lender_phone',
      'currency_symbol',
      'currency_code',
      'upcoming_reminder_days',
      'cibil_min_unsecured',
      'unsecured_limit_excellent',
      'unsecured_limit_good',
      'unsecured_limit_fair',
      'property_ltv_excellent',
      'property_ltv_good',
      'property_ltv_fair',
      'property_ltv_subprime',
      'other_collateral_ltv_bonus',
      'cibil_live_api_url',
      'cibil_live_api_key',
    ];
    for (const k of allowedKeys) {
      if (typeof updates[k] === 'string') {
        await db.query(
          `INSERT INTO settings (key, value) VALUES ($1, $2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [k, updates[k].trim()]
        );
      }
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Update settings error:', err);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

app.post('/api/admin/seed-demo', async (_req, res) => {
  try {
    const db = await getDb();
    await seedSamplePortfolio(db);
    res.json({ ok: true });
  } catch (err) {
    console.error('Seed demo error:', err);
    res.status(500).json({ error: 'Failed to seed sample portfolio' });
  }
});

app.post('/api/admin/clear-all', async (_req, res) => {
  try {
    const db = await getDb();
    await clearAllPortfolioData(db);
    res.json({ ok: true });
  } catch (err) {
    console.error('Clear portfolio error:', err);
    res.status(500).json({ error: 'Failed to clear portfolio data' });
  }
});

// Serve built web/PWA bundle in single-port mode if present
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

getDb()
  .then((db) => ensureAdminUser(db))
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      const ips = getLanAddresses();
      console.log(`LendFlow LMS API Server running on http://localhost:${PORT}`);
      if (ips.length > 0) {
        console.log(`LAN / Android access: http://${ips[0]}:${PORT}`);
      }
    });
  })
  .catch((err) => {
    console.error('Failed to start LendFlow server:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
