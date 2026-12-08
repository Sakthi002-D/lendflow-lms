import express from 'express';
import cors from 'cors';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Temporal } from 'temporal-polyfill';
import crypto from 'node:crypto';
import { getDb, clearAllPortfolioData, seedSamplePortfolio, uploadsDir } from './db.js';
import type { Db } from './db.js';
import {
  HttpError,
  assertPrincipalTimeline,
  findRecentDuplicate,
  generateNextCode,
  parseAmount,
  parseIsoDate,
  parseRate,
  positiveId,
  recalculateLoanPrincipalState,
  removeUnreferencedFiles,
  resolveUploadPath,
  sendError,
  text,
  writeTransaction,
} from './ledger-ops.js';
import { corsOptions, ensureAdminUser, registerAuthRoutes, requireAuth } from './auth.js';
import {
  LoanRow,
  TransactionRow,
  computeLoanMetrics,
  buildLedgerForLoans,
  buildReminders,
  getTodayPlainDate,
  interestPayableOn,
  liveTransactions,
  principalFromTransactions,
  round2,
  settledState,
  settlementQuote,
} from './engine.js';
import { LoanCategory, SECURITY_ASSET_TYPES, SecurityAssetType, normalizePan, validatePan } from './pan.js';
import { applyLoanEdit, fieldLabel, previewLoanEdit } from './loan-edit.js';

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

// Settings kept in the database from the removed CIBIL / eligibility feature. They are not
// deleted, but they are no longer sent to the app (one of them held an API key).
const RETIRED_SETTING_KEYS = new Set([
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
]);

function publicSettings(settings: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(settings).filter(([k]) => !RETIRED_SETTING_KEYS.has(k)));
}

/** Client row without the retired CIBIL columns (the columns and their data stay in the database). */
function withoutCibil<T extends Record<string, unknown>>(row: T): Omit<T, 'cibil_score' | 'cibil_band' | 'cibil_report_json' | 'cibil_checked_at'> {
  const { cibil_score: _s, cibil_band: _b, cibil_report_json: _r, cibil_checked_at: _c, ...rest } = row;
  return rest;
}

/** Client as sent to the app: no CIBIL columns, no storage path; has_photo / photo_version instead. */
function publicClient(row: Record<string, unknown>) {
  const { photo_rel_path: photoPath, ...rest } = withoutCibil(row);
  const p = typeof photoPath === 'string' ? photoPath : '';
  return { ...rest, has_photo: p !== '', photo_version: p ? path.basename(p).replace(/\.[^.]+$/, '') : null };
}

const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** Recognises JPEG / PNG / WebP by their first bytes (the declared type is not trusted). */
function photoKind(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' };
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}

/** Removes old profile photo files that no client row references any more (call after commit). */
async function removeUnreferencedPhotos(relPaths: Array<string | null | undefined>): Promise<void> {
  const db = await getDb();
  for (const rel of [...new Set(relPaths.filter((p): p is string => Boolean(p)))]) {
    try {
      const refs = await db.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM clients WHERE photo_rel_path = $1`, [rel]);
      if (Number(refs.rows[0]?.n ?? 0) > 0) continue;
      const abs = resolveUploadPath(rel);
      if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch (err) {
      console.error('Could not remove old client photo:', (err as Error)?.message ?? 'unknown');
    }
  }
}

/** Loan row without the retired eligibility columns (kept in the database, not sent to the app). */
function withoutRetiredLoanFields<T extends Record<string, unknown>>(row: T) {
  const { ltv_limit_percent: _l, cibil_score_at_disbursement: _c, policy_override: _p, override_reason: _o, ...rest } = row;
  return rest;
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

      return {
        ...publicClient(c as unknown as Record<string, unknown>),
        pan_number: resolvedPan,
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

    const lanIps = getLanAddresses();

    res.json({
      today: today.toString(),
      settings: publicSettings(settings),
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
        // Loan-based counts (not affected by dismissing / snoozing reminders).
        overdue_loans_count: activeLoans.filter((l) => l.health_status === 'OVERDUE').length,
        due_today_loans_count: activeLoans.filter((l) => l.health_status === 'DUE_TODAY').length,
        // Money actually received (REPAYMENT entries only; waivers are not collections).
        total_collected: round2(
          liveTransactions(txRes.rows).filter((t) => t.tx_type === 'REPAYMENT').reduce((s, t) => s + Number(t.total_amount), 0)
        ),
        total_principal_repaid: round2(
          liveTransactions(txRes.rows).filter((t) => t.tx_type === 'REPAYMENT').reduce((s, t) => s + Number(t.principal_component), 0)
        ),
        total_waived: round2(
          liveTransactions(txRes.rows).filter((t) => t.tx_type === 'WAIVER').reduce((s, t) => s + Number(t.total_amount), 0)
        ),
        // Reminder-based counts (used by the Reminders tab filters).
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

    res.json({
      client: {
        ...publicClient(rawClient as unknown as Record<string, unknown>),
        pan_number: resolvedPan,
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
    const full_name = text(req.body?.full_name, 200);
    const phone = text(req.body?.phone, 50);
    const email = text(req.body?.email, 200);
    const address = text(req.body?.address, 1000);
    const pan_number = text(req.body?.pan_number, 20);
    const id_proof_ref = text(req.body?.id_proof_ref, 200);
    const notes = text(req.body?.notes);
    if (!full_name || !phone) {
      res.status(400).json({ error: 'Client full name and phone number are required.' });
      return;
    }

    const candidatePan = normalizePan(pan_number) || extractPanFromText(id_proof_ref);
    if (pan_number && !validatePan(pan_number).valid) {
      res.status(400).json({ error: validatePan(pan_number).error });
      return;
    }

    const created = await writeTransaction(async (tx) => {
      const code = await generateNextCode(tx, 'CLT-', 'clients', 'code', 3, 1);
      const result = await tx.query(
        `INSERT INTO clients (code, full_name, phone, email, address, pan_number, id_proof_ref, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [code, full_name, phone, email, address, candidatePan, id_proof_ref || (candidatePan ? `PAN: ${candidatePan}` : ''), notes]
      );
      return result.rows[0] as Record<string, unknown>;
    });
    res.status(201).json(publicClient(created));
  } catch (err) {
    sendError(res, err, 'Create client error', 'Failed to create client');
  }
});

app.put('/api/clients/:id', async (req, res) => {
  try {
    const clientId = positiveId(req.params.id);
    const full_name = text(req.body?.full_name, 200);
    const phone = text(req.body?.phone, 50);
    const email = text(req.body?.email, 200);
    const address = text(req.body?.address, 1000);
    const pan_number = text(req.body?.pan_number, 20);
    const id_proof_ref = text(req.body?.id_proof_ref, 200);
    const notes = text(req.body?.notes);
    if (!clientId) {
      res.status(404).json({ error: 'Client not found' });
      return;
    }
    if (!full_name || !phone) {
      res.status(400).json({ error: 'Client full name and phone number are required.' });
      return;
    }
    if (pan_number && !validatePan(pan_number).valid) {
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

    const result = await db.query(
      `UPDATE clients
       SET full_name = $1,
           phone = $2,
           email = $3,
           address = $4,
           pan_number = $5,
           id_proof_ref = $6,
           notes = $7
       WHERE id = $8 RETURNING *`,
      [full_name, phone, email, address, resolvedPan, id_proof_ref, notes, clientId]
    );
    res.json(publicClient(result.rows[0] as Record<string, unknown>));
  } catch (err) {
    sendError(res, err, 'Update client error', 'Failed to update client');
  }
});

app.delete('/api/clients/:id', async (req, res) => {
  try {
    const clientId = positiveId(req.params.id);
    if (!clientId) {
      res.status(404).json({ error: 'Client not found' });
      return;
    }
    // Delete the records first (documents cascade), then remove only files nobody else references.
    const paths = await writeTransaction(async (tx) => {
      const exists = await tx.query(`SELECT 1 FROM clients WHERE id = $1`, [clientId]);
      if (exists.rows.length === 0) throw new HttpError(404, 'Client not found');
      const docs = await tx.query<LoanDocumentRow>(
        `SELECT storage_rel_path FROM loan_documents WHERE client_id = $1`,
        [clientId]
      );
      const photo = await tx.query<{ photo_rel_path: string }>(`SELECT photo_rel_path FROM clients WHERE id = $1`, [clientId]);
      await tx.query(`DELETE FROM clients WHERE id = $1`, [clientId]);
      return { docs: docs.rows.map((d) => d.storage_rel_path), photo: photo.rows[0]?.photo_rel_path };
    });
    await removeUnreferencedFiles(paths.docs);
    await removeUnreferencedPhotos([paths.photo]);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Delete client error', 'Failed to delete client');
  }
});

// ==================== CLIENT PROFILE PHOTO ====================

/** Saves or replaces the client's profile photo (JPEG / PNG / WebP, up to 5 MB). */
app.put('/api/clients/:id/photo', async (req, res) => {
  let writtenAbs: string | null = null;
  try {
    const clientId = positiveId(req.params.id);
    if (!clientId) throw new HttpError(404, 'Client not found');
    const raw = req.body?.data_base64;
    if (typeof raw !== 'string' || raw.length === 0) throw new HttpError(400, 'Photo data is missing.');
    const buf = Buffer.from(raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw, 'base64');
    if (buf.byteLength === 0) throw new HttpError(400, 'The photo is empty.');
    if (buf.byteLength > PHOTO_MAX_BYTES) throw new HttpError(400, 'The photo must be 5 MB or smaller.');
    const kind = photoKind(buf);
    if (!kind) throw new HttpError(400, 'Please use a JPG, PNG or WebP photo.');

    const result = await writeTransaction(async (tx) => {
      const c = await tx.query<{ code: string; photo_rel_path: string }>(`SELECT code, photo_rel_path FROM clients WHERE id = $1`, [clientId]);
      if (c.rows.length === 0) throw new HttpError(404, 'Client not found');
      const folder = `client-photos/${c.rows[0].code.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      fs.mkdirSync(path.join(uploadsDir, folder), { recursive: true });
      const rel = `${folder}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${kind.ext}`;
      writtenAbs = path.join(uploadsDir, rel);
      fs.writeFileSync(writtenAbs, buf, { flag: 'wx' });
      await tx.query(`UPDATE clients SET photo_rel_path = $1 WHERE id = $2`, [rel, clientId]);
      return { rel, old: c.rows[0].photo_rel_path };
    });
    writtenAbs = null; // committed: keep the new file
    await removeUnreferencedPhotos([result.old]);
    res.json({ ok: true, photo_version: path.basename(result.rel).replace(/\.[^.]+$/, '') });
  } catch (err) {
    if (writtenAbs) {
      try { fs.unlinkSync(writtenAbs); } catch { /* ignore */ }
    }
    sendError(res, err, 'Client photo upload error', 'Failed to save the photo');
  }
});

app.get('/api/clients/:id/photo', async (req, res) => {
  try {
    const clientId = positiveId(req.params.id);
    const db = await getDb();
    const r = clientId ? await db.query<{ photo_rel_path: string }>(`SELECT photo_rel_path FROM clients WHERE id = $1`, [clientId]) : { rows: [] };
    const rel = r.rows[0]?.photo_rel_path;
    const abs = rel ? resolveUploadPath(rel) : null;
    if (!abs || !fs.existsSync(abs)) throw new HttpError(404, 'No photo for this client');
    const ext = path.extname(abs).toLowerCase();
    res.setHeader('Content-Type', ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(fs.readFileSync(abs));
  } catch (err) {
    sendError(res, err, 'Client photo read error', 'Failed to load the photo');
  }
});

app.delete('/api/clients/:id/photo', async (req, res) => {
  try {
    const clientId = positiveId(req.params.id);
    if (!clientId) throw new HttpError(404, 'Client not found');
    const old = await writeTransaction(async (tx) => {
      const c = await tx.query<{ photo_rel_path: string }>(`SELECT photo_rel_path FROM clients WHERE id = $1`, [clientId]);
      if (c.rows.length === 0) throw new HttpError(404, 'Client not found');
      await tx.query(`UPDATE clients SET photo_rel_path = '' WHERE id = $1`, [clientId]);
      return c.rows[0].photo_rel_path;
    });
    await removeUnreferencedPhotos([old]);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Client photo delete error', 'Failed to remove the photo');
  }
});

app.post('/api/loans', async (req, res) => {
  try {
    const body = req.body ?? {};
    const {
      interest_type = 'REDUCING',
      loan_category = 'UNSECURED',
      asset_type = 'NONE',
    } = body;
    const client_id = positiveId(body.client_id);
    const principal = parseAmount(body.principal_disbursed, null);
    const rate = parseRate(body.monthly_interest_rate);
    const parsedDisb = parseIsoDate(body.disbursement_date);
    const maturityRaw = text(body.maturity_date, 10);
    const maturity = maturityRaw ? parseIsoDate(maturityRaw) : null;
    const dueDayRaw = body.due_day;
    const collateral_note = text(body.collateral_note);
    const payment_mode = text(body.payment_mode, 40) || 'BANK_TRANSFER';
    const reference_no = text(body.reference_no, 200);
    const notes = text(body.notes);

    if (!client_id || !(principal !== null && principal > 0) || rate === null || !parsedDisb) {
      res.status(400).json({
        error: 'Valid client, principal amount, monthly interest rate, and disbursement date are required.',
      });
      return;
    }
    if (rate > 100) {
      res.status(400).json({ error: 'Monthly interest rate must be between 0 and 100%.' });
      return;
    }
    if (Temporal.PlainDate.compare(parsedDisb, getTodayPlainDate()) > 0) {
      res.status(400).json({ error: `Loan date cannot be in the future (today is ${getTodayPlainDate().toString()}).` });
      return;
    }
    if (maturityRaw && (!maturity || Temporal.PlainDate.compare(maturity, parsedDisb) < 0)) {
      res.status(400).json({ error: 'Maturity date must be a valid date on or after the disbursement date.' });
      return;
    }
    let resolvedDueDay = parsedDisb.day;
    if (dueDayRaw !== undefined && dueDayRaw !== null && dueDayRaw !== '' && Number(dueDayRaw) !== 0) {
      const d = Number(dueDayRaw);
      if (!Number.isInteger(d) || d < 1 || d > 31) {
        res.status(400).json({ error: 'Due day must be a whole number from 1 to 31.' });
        return;
      }
      resolvedDueDay = d;
    }

    const resolvedCategory: LoanCategory = loan_category === 'SECURED' ? 'SECURED' : 'UNSECURED';
    const resolvedAssetType: SecurityAssetType =
      resolvedCategory === 'SECURED'
        ? SECURITY_ASSET_TYPES.includes(asset_type as SecurityAssetType)
          ? (asset_type as SecurityAssetType)
          : 'PROPERTY_MORTGAGE'
        : 'NONE';
    const collateralParsed = parseAmount(body.collateral_value, 0);
    if (collateralParsed === null) {
      res.status(400).json({ error: 'Collateral value must be a valid amount.' });
      return;
    }
    const resolvedCollateralVal = resolvedCategory === 'SECURED' ? collateralParsed : 0;
    const resolvedPropId = resolvedCategory === 'SECURED' ? text(body.property_identifier, 200) : '';

    const db = await getDb();
    const clientRes = await db.query(`SELECT 1 FROM clients WHERE id = $1`, [client_id]);
    if (clientRes.rows.length === 0) {
      res.status(400).json({ error: 'Selected client does not exist.' });
      return;
    }

    // Loan + its DISBURSEMENT entry are written together or not at all.
    const loan = await writeTransaction(async (tx) => {
      const loanCode = await generateNextCode(tx, 'LN-', 'loans', 'loan_code', 4, 1001);
      const receiptNo = await generateNextCode(tx, `RCP-${parsedDisb.year}-`, 'transactions', 'receipt_no', 4, 1);

      const loanInsert = await tx.query<LoanRow>(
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
          client_id,
          principal,
          rate,
          interest_type === 'FIXED' ? 'FIXED' : 'REDUCING',
          parsedDisb.toString(),
          resolvedDueDay,
          maturity ? maturity.toString() : '',
          collateral_note,
          resolvedCategory,
          resolvedAssetType,
          resolvedPropId,
          resolvedCollateralVal,
          0, // ltv_limit_percent: retired (CIBIL / eligibility removed)
          0, // cibil_score_at_disbursement: retired
          false, // policy_override: retired
          '', // override_reason: retired
          notes,
        ]
      );
      const created = loanInsert.rows[0];

      await tx.query(
        `INSERT INTO transactions (
          receipt_no, loan_id, client_id, tx_type, tx_date,
          total_amount, interest_component, principal_component,
          payment_mode, reference_no, balance_principal_after, notes
        ) VALUES ($1, $2, $3, 'DISBURSEMENT', $4, $5, 0, $5, $6, $7, $5, $8)`,
        [receiptNo, created.id, client_id, parsedDisb.toString(), principal, payment_mode, reference_no, notes || 'Initial loan disbursement']
      );
      return created;
    });

    res.status(201).json(withoutRetiredLoanFields(loan as unknown as Record<string, unknown>));
  } catch (err) {
    sendError(res, err, 'Create loan error', 'Failed to create loan');
  }
});

// ==================== LOAN EDIT (corrections, with preview + audit history) ====================

async function editContext(asOf: unknown) {
  const db = await getDb();
  const sRes = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE key IN ('upcoming_reminder_days', 'currency_symbol')`
  );
  const s = Object.fromEntries(sRes.rows.map((r) => [r.key, r.value]));
  return {
    today: getTodayPlainDate(typeof asOf === 'string' ? asOf : undefined),
    upcomingDays: Number(s.upcoming_reminder_days || 7),
    currency: s.currency_symbol || '₹',
  };
}

function editInput(body: unknown): Record<string, unknown> {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const changes = b.changes;
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new HttpError(400, 'Nothing to change.');
  }
  return changes as Record<string, unknown>;
}

function publicPreview(p: Awaited<ReturnType<typeof previewLoanEdit>>) {
  const { next: _next, ...rest } = p;
  return rest;
}

/** Shows what an edit would change (fields, balances, warnings) without saving anything. */
app.post('/api/loans/:id/edit-preview', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    if (!loanId) throw new HttpError(404, 'Loan not found');
    const input = editInput(req.body);
    const ctx = await editContext(req.query.asOf);
    const db = await getDb();
    const preview = await previewLoanEdit(db, loanId, input, ctx.today, ctx.upcomingDays, ctx.currency);
    res.json(publicPreview(preview));
  } catch (err) {
    sendError(res, err, 'Loan edit preview error', 'Failed to preview the loan change');
  }
});

/**
 * Saves a loan correction. Financial changes (principal, loan date, rate, interest type, due day)
 * need confirm: true and a reason; otherwise 409 CONFIRM_REQUIRED with the preview.
 * Payments and top-ups are never changed; each changed field is written to loan_change_log.
 */
app.put('/api/loans/:id', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    if (!loanId) throw new HttpError(404, 'Loan not found');
    const input = editInput(req.body);
    const reason = text(req.body?.reason, 500);
    const confirmed = req.body?.confirm === true;
    const ctx = await editContext(req.query.asOf);
    const changedBy = String((res.locals.user as { username?: string } | undefined)?.username || '');

    const result = await writeTransaction(async (tx) => {
      const preview = await previewLoanEdit(tx, loanId, input, ctx.today, ctx.upcomingDays, ctx.currency);
      if (preview.changes.length === 0) throw new HttpError(400, 'Nothing changed.');
      if (preview.financial && (!confirmed || !reason)) {
        throw new HttpError(
          409,
          'This change affects balances or interest. Review the impact, give a reason and confirm to save.',
          { code: 'CONFIRM_REQUIRED', preview: publicPreview(preview) }
        );
      }
      await applyLoanEdit(tx, preview, changedBy, reason);
      const loan = (await tx.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId])).rows[0];
      return { loan: withoutRetiredLoanFields(loan as unknown as Record<string, unknown>), preview: publicPreview(preview) };
    });
    res.json(result);
  } catch (err) {
    sendError(res, err, 'Loan edit error', 'Failed to save the loan change');
  }
});

/** Edit history of one loan, newest first. */
app.get('/api/loans/:id/history', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    if (!loanId) throw new HttpError(404, 'Loan not found');
    const db = await getDb();
    const exists = await db.query(`SELECT 1 FROM loans WHERE id = $1`, [loanId]);
    if (exists.rows.length === 0) throw new HttpError(404, 'Loan not found');
    const rows = await db.query<{
      id: number; changed_at: string; changed_by: string; field: string; old_value: string; new_value: string; reason: string;
    }>(
      `SELECT id, changed_at::text AS changed_at, changed_by, field, old_value, new_value, reason
       FROM loan_change_log WHERE loan_id = $1 ORDER BY id DESC`,
      [loanId]
    );
    res.json(rows.rows.map((r) => ({ ...r, label: fieldLabel(r.field) })));
  } catch (err) {
    sendError(res, err, 'Loan history error', 'Failed to load the loan history');
  }
});

app.post('/api/loans/:id/payment', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    const body = req.body ?? {};
    const intAmt = parseAmount(body.interest_component);
    const prinAmt = parseAmount(body.principal_component);
    const parsedDate = parseIsoDate(body.tx_date);
    const txType = body.tx_type === 'WAIVER' ? 'WAIVER' : 'REPAYMENT';
    const payment_mode = text(body.payment_mode, 40) || 'UPI';
    const reference_no = text(body.reference_no, 200);
    const notes = text(body.notes);
    const allowDuplicate = body.allow_duplicate === true;

    if (!loanId) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    if (intAmt === null || prinAmt === null) {
      res.status(400).json({ error: 'Interest and principal amounts must be valid non-negative numbers.' });
      return;
    }
    const totalAmt = round2(intAmt + prinAmt);
    if (totalAmt <= 0 || !parsedDate) {
      res.status(400).json({ error: 'Payment date and a positive interest or principal amount are required.' });
      return;
    }
    const today = getTodayPlainDate();
    if (Temporal.PlainDate.compare(parsedDate, today) > 0) {
      res.status(400).json({ error: `Payment date cannot be in the future (today is ${today.toString()}).` });
      return;
    }
    if (body.close_loan === true) {
      // Loans close by themselves once principal and interest are settled (or interest is waived).
      res.status(400).json({ error: 'A loan cannot be closed by hand. Use Settle loan, which records the final payment and any waiver.' });
      return;
    }
    if (txType === 'WAIVER' && (prinAmt > 0 || !notes)) {
      res.status(400).json({ error: 'A waiver is for interest only and needs a reason in the notes.' });
      return;
    }

    const created = await writeTransaction(async (tx) => {
      const loanRes = await tx.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
      if (loanRes.rows.length === 0) throw new HttpError(404, 'Loan not found');
      const loan = loanRes.rows[0];
      if (loan.status === 'CLOSED') {
        throw new HttpError(409, `${loan.loan_code} is closed. To correct it, reverse its closing receipt first.`);
      }
      if (parsedDate.toString() < loan.disbursement_date) {
        throw new HttpError(400, `Payment date cannot be before the loan's disbursement date (${loan.disbursement_date}).`);
      }

      if (!allowDuplicate) {
        const dup = await findRecentDuplicate(tx, {
          loanId, txType, date: parsedDate.toString(), interest: intAmt, principal: prinAmt, mode: payment_mode, reference: reference_no,
        });
        if (dup) {
          throw new HttpError(409, `An identical payment was just recorded (${dup}). Record it again only if this is a second payment.`, {
            code: 'DUPLICATE_PAYMENT',
            duplicate_of: dup,
          });
        }
      }
      // Principal can never go below zero at any point in time (handles back-dated payments).
      if (prinAmt > 0) await assertPrincipalTimeline(tx, loanId, parsedDate.toString(), -prinAmt);

      // Interest may not exceed what is payable up to this date (no silent advance credit).
      if (intAmt > 0) {
        const loanTxs = (await tx.query<TransactionRow>(`SELECT * FROM transactions WHERE loan_id = $1 AND reversed_at = ''`, [loanId])).rows;
        const payable = interestPayableOn(loan, loanTxs, parsedDate.toString(), prinAmt, today);
        if (intAmt > payable + 0.009) {
          throw new HttpError(
            400,
            `Interest of ${intAmt.toLocaleString('en-IN')} is more than the interest payable up to ${parsedDate.toString()} (${payable.toLocaleString('en-IN')}).`,
            { code: 'INTEREST_TOO_HIGH', interest_payable: payable }
          );
        }
      }

      const receiptNo = await generateNextCode(tx, `RCP-${parsedDate.year}-`, 'transactions', 'receipt_no', 4, 1);
      const txInsert = await tx.query<{ id: number }>(
        `INSERT INTO transactions (
          receipt_no, loan_id, client_id, tx_type, tx_date,
          total_amount, interest_component, principal_component,
          payment_mode, reference_no, balance_principal_after, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11) RETURNING id`,
        [receiptNo, loanId, loan.client_id, txType, parsedDate.toString(), totalAmt, intAmt, prinAmt, payment_mode, reference_no, notes]
      );

      // Balances in date order; closes the loan only when principal AND interest are settled.
      await recalculateLoanPrincipalState(tx, loanId);
      return (await tx.query(`SELECT * FROM transactions WHERE id = $1`, [txInsert.rows[0].id])).rows[0];
    });

    res.status(201).json(created);
  } catch (err) {
    sendError(res, err, 'Record payment error', 'Failed to record payment');
  }
});

app.post('/api/loans/:id/topup', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    const body = req.body ?? {};
    const topupAmt = parseAmount(body.amount, null);
    const parsedDate = parseIsoDate(body.tx_date);
    const payment_mode = text(body.payment_mode, 40) || 'BANK_TRANSFER';
    const reference_no = text(body.reference_no, 200);
    const notes = text(body.notes);
    const allowDuplicate = body.allow_duplicate === true;

    if (!loanId) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    if (!(topupAmt !== null && topupAmt > 0) || !parsedDate) {
      res.status(400).json({ error: 'Valid top-up amount and date are required.' });
      return;
    }
    if (Temporal.PlainDate.compare(parsedDate, getTodayPlainDate()) > 0) {
      res.status(400).json({ error: `Top-up date cannot be in the future (today is ${getTodayPlainDate().toString()}).` });
      return;
    }

    const created = await writeTransaction(async (tx) => {
      const loanRes = await tx.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId]);
      if (loanRes.rows.length === 0) throw new HttpError(404, 'Loan not found');
      const loan = loanRes.rows[0];
      if (parsedDate.toString() < loan.disbursement_date) {
        throw new HttpError(400, `Top-up date cannot be before the loan's disbursement date (${loan.disbursement_date}).`);
      }
      if (!allowDuplicate) {
        const dup = await findRecentDuplicate(tx, {
          loanId, txType: 'TOP_UP', date: parsedDate.toString(), interest: 0, principal: topupAmt, mode: payment_mode, reference: reference_no,
        });
        if (dup) {
          throw new HttpError(409, `An identical top-up was just recorded (${dup}). Record it again only if this is a second top-up.`, {
            code: 'DUPLICATE_PAYMENT',
            duplicate_of: dup,
          });
        }
      }

      const receiptNo = await generateNextCode(tx, `RCP-${parsedDate.year}-`, 'transactions', 'receipt_no', 4, 1);
      const txInsert = await tx.query<{ id: number }>(
        `INSERT INTO transactions (
          receipt_no, loan_id, client_id, tx_type, tx_date,
          total_amount, interest_component, principal_component,
          payment_mode, reference_no, balance_principal_after, notes
        ) VALUES ($1, $2, $3, 'TOP_UP', $4, $5, 0, $5, $6, $7, 0, $8) RETURNING id`,
        [receiptNo, loanId, loan.client_id, parsedDate.toString(), topupAmt, payment_mode, reference_no, notes || 'Additional principal top-up']
      );
      // Re-opens a closed loan, as before (principal > 0 after the top-up).
      await recalculateLoanPrincipalState(tx, loanId);
      return (await tx.query(`SELECT * FROM transactions WHERE id = $1`, [txInsert.rows[0].id])).rows[0];
    });

    res.status(201).json(created);
  } catch (err) {
    sendError(res, err, 'Top-up error', 'Failed to record top-up');
  }
});

// ---------------------------------------------------------------------------
// Receipt reversal: a receipt is never deleted. It stays on record (number, date, amounts) and is
// marked reversed with when, by whom and why; every calculation then ignores it.
// ---------------------------------------------------------------------------

app.delete('/api/transactions/:id', (_req, res) => {
  res.status(405).json({ error: 'Receipts cannot be deleted. Reverse the receipt instead (a reason is required).' });
});

async function checkReversal(db: Db, txId: number) {
  const row = (await db.query<TransactionRow>(`SELECT * FROM transactions WHERE id = $1`, [txId])).rows[0];
  if (!row) throw new HttpError(404, 'Receipt not found');
  if (row.reversed_at) throw new HttpError(409, `${row.receipt_no} was already reversed.`);
  if (row.tx_type === 'DISBURSEMENT') {
    throw new HttpError(400, 'The loan disbursement cannot be reversed. Use Edit loan to correct its amount or date.');
  }
  const loan = (await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [row.loan_id])).rows[0];
  const live = (await db.query<TransactionRow>(
    `SELECT * FROM transactions WHERE loan_id = $1 AND reversed_at = '' ORDER BY tx_date ASC, id ASC`,
    [row.loan_id]
  )).rows;
  const remaining = live.filter((t) => t.id !== txId);
  // Without this receipt the principal must never go below zero (e.g. a top-up later repayments used).
  let running = 0;
  for (const t of remaining) {
    const p = Number(t.principal_component);
    running = round2(running + (t.tx_type === 'DISBURSEMENT' || t.tx_type === 'TOP_UP' ? p : -p));
    if (running < -0.009) {
      throw new HttpError(400, `${row.receipt_no} cannot be reversed: the principal repayment on ${t.tx_date} depends on it. Reverse that repayment first.`);
    }
  }
  return { row, loan, live, remaining };
}

function reversalPreview(c: Awaited<ReturnType<typeof checkReversal>>, today: Temporal.PlainDate) {
  const pick = (m: ReturnType<typeof computeLoanMetrics>) => ({
    status: m.status,
    principal_outstanding: m.principal_outstanding,
    accrued_interest_unpaid: m.accrued_interest_unpaid,
    total_outstanding: m.total_outstanding,
    total_interest_paid: m.total_interest_paid,
    next_due_date: m.next_due_date,
    next_due_amount: m.next_due_amount,
  });
  const before = computeLoanMetrics(c.loan, c.live, today, 7);
  const state = settledState(c.loan, c.remaining, today);
  const loanAfter: LoanRow = {
    ...c.loan,
    status: state.status,
    closed_date: state.closed_date,
    principal_outstanding: principalFromTransactions(c.remaining).owed,
    principal_disbursed: principalFromTransactions(c.remaining).lent,
  };
  const after = computeLoanMetrics(loanAfter, c.remaining, today, 7);
  return {
    receipt_no: c.row.receipt_no,
    tx_type: c.row.tx_type,
    tx_date: c.row.tx_date,
    total_amount: Number(c.row.total_amount),
    interest_component: Number(c.row.interest_component),
    principal_component: Number(c.row.principal_component),
    loan_code: c.loan.loan_code,
    before: pick(before),
    after: pick(after),
    reopens_loan: before.status === 'CLOSED' && after.status === 'ACTIVE',
  };
}

/** Shows what reversing a receipt would change, without saving anything. */
app.post('/api/transactions/:id/reverse-preview', async (req, res) => {
  try {
    const txId = positiveId(req.params.id);
    if (!txId) throw new HttpError(404, 'Receipt not found');
    const db = await getDb();
    res.json(reversalPreview(await checkReversal(db, txId), getTodayPlainDate()));
  } catch (err) {
    sendError(res, err, 'Reverse preview error', 'Failed to preview the reversal');
  }
});

/** Reverses a receipt. Needs a reason and confirm: true; otherwise 409 CONFIRM_REQUIRED with the preview. */
app.post('/api/transactions/:id/reverse', async (req, res) => {
  try {
    const txId = positiveId(req.params.id);
    if (!txId) throw new HttpError(404, 'Receipt not found');
    const reason = text(req.body?.reason, 500);
    if (!reason) throw new HttpError(400, 'Give a reason for reversing this receipt.');
    const today = getTodayPlainDate();
    const by = String((res.locals.user as { username?: string } | undefined)?.username || '');
    const result = await writeTransaction(async (tx) => {
      const c = await checkReversal(tx, txId);
      const preview = reversalPreview(c, today);
      if (req.body?.confirm !== true) {
        throw new HttpError(409, 'Review the effect of this reversal and confirm.', { code: 'CONFIRM_REQUIRED', preview });
      }
      await tx.query(
        `UPDATE transactions SET reversed_at = $1, reversed_by = $2, reversal_reason = $3 WHERE id = $4 AND reversed_at = ''`,
        [new Date().toISOString(), by, reason, txId]
      );
      await recalculateLoanPrincipalState(tx, c.loan.id);
      const row = (await tx.query(`SELECT * FROM transactions WHERE id = $1`, [txId])).rows[0];
      const loan = (await tx.query<LoanRow>(`SELECT status, principal_outstanding FROM loans WHERE id = $1`, [c.loan.id])).rows[0];
      return { transaction: row, loan_status: loan.status, preview };
    });
    res.json(result);
  } catch (err) {
    sendError(res, err, 'Reverse receipt error', 'Failed to reverse the receipt');
  }
});

// ---------------------------------------------------------------------------
// Settlement: close a loan by paying all principal + interest up to the settlement day
// (the running month charged by days). Unpaid interest can only be dropped by an explicit waiver.
// ---------------------------------------------------------------------------

async function settlementContext(db: Db, loanId: number, dateRaw: unknown, today: Temporal.PlainDate) {
  const loan = (await db.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId])).rows[0];
  if (!loan) throw new HttpError(404, 'Loan not found');
  if (loan.status === 'CLOSED') throw new HttpError(409, `${loan.loan_code} is already closed.`);
  const date = dateRaw === undefined || dateRaw === '' ? today : parseIsoDate(dateRaw);
  if (!date) throw new HttpError(400, 'Settlement date must be a valid date (YYYY-MM-DD).');
  if (Temporal.PlainDate.compare(date, today) > 0) throw new HttpError(400, `Settlement date cannot be in the future (today is ${today.toString()}).`);
  if (date.toString() < loan.disbursement_date) throw new HttpError(400, `Settlement date cannot be before the loan date (${loan.disbursement_date}).`);
  const txs = (await db.query<TransactionRow>(
    `SELECT * FROM transactions WHERE loan_id = $1 AND reversed_at = '' ORDER BY tx_date ASC, id ASC`,
    [loanId]
  )).rows;
  const last = txs[txs.length - 1]?.tx_date || loan.disbursement_date;
  if (date.toString() < last) throw new HttpError(400, `Settlement date cannot be before the last receipt (${last}).`);
  return { loan, txs, quote: settlementQuote(loan, txs, date.toString(), today) };
}

app.get('/api/loans/:id/settlement-quote', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    if (!loanId) throw new HttpError(404, 'Loan not found');
    const db = await getDb();
    res.json((await settlementContext(db, loanId, req.query.date, getTodayPlainDate())).quote);
  } catch (err) {
    sendError(res, err, 'Settlement quote error', 'Failed to work out the settlement amount');
  }
});

app.post('/api/loans/:id/settle', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    if (!loanId) throw new HttpError(404, 'Loan not found');
    const body = req.body ?? {};
    const waive = parseAmount(body.waive_interest, 0);
    const waiverReason = text(body.waiver_reason, 500);
    const expectedTotal = body.expected_total === undefined ? null : parseAmount(body.expected_total, null);
    const payment_mode = text(body.payment_mode, 40) || 'CASH';
    const reference_no = text(body.reference_no, 200);
    const notes = text(body.notes);
    if (waive === null) throw new HttpError(400, 'Waived interest must be a valid amount.');
    if (waive > 0 && !waiverReason) throw new HttpError(400, 'Give a reason for waiving interest.');
    const today = getTodayPlainDate();

    const result = await writeTransaction(async (tx) => {
      const { loan, quote } = await settlementContext(tx, loanId, body.date, today);
      if (waive > quote.interest_due + 0.009) {
        throw new HttpError(400, `The waiver (${waive}) is more than the interest due (${quote.interest_due}).`);
      }
      const interestCollected = round2(quote.interest_due - waive);
      const collected = round2(quote.principal + interestCollected);
      if (expectedTotal !== null && Math.abs(expectedTotal - collected) > 0.009) {
        throw new HttpError(409, 'The settlement amount has changed. Refresh the quote and try again.', { code: 'QUOTE_CHANGED', quote });
      }
      const insert = async (type: 'REPAYMENT' | 'WAIVER', interest: number, principal: number, note: string) => {
        const receiptNo = await generateNextCode(tx, `RCP-${quote.date.slice(0, 4)}-`, 'transactions', 'receipt_no', 4, 1);
        const r = await tx.query<{ id: number }>(
          `INSERT INTO transactions (
            receipt_no, loan_id, client_id, tx_type, tx_date,
            total_amount, interest_component, principal_component,
            payment_mode, reference_no, balance_principal_after, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, $11) RETURNING id`,
          [receiptNo, loanId, loan.client_id, type, quote.date, round2(interest + principal), interest, principal,
            type === 'WAIVER' ? 'WAIVER' : payment_mode, type === 'WAIVER' ? '' : reference_no, note]
        );
        return r.rows[0].id;
      };
      const ids: number[] = [];
      if (collected > 0) ids.push(await insert('REPAYMENT', interestCollected, quote.principal, notes || 'Full settlement'));
      if (waive > 0) ids.push(await insert('WAIVER', waive, 0, `Interest waived at settlement — ${waiverReason}`));
      if (ids.length === 0) throw new HttpError(400, 'Nothing to settle.');

      await recalculateLoanPrincipalState(tx, loanId);
      const after = (await tx.query<LoanRow>(`SELECT * FROM loans WHERE id = $1`, [loanId])).rows[0];
      if (after.status !== 'CLOSED') {
        // Should never happen: the quote covers everything. Roll back rather than leave a half-settled loan.
        throw new Error(`Settlement of ${loan.loan_code} did not close the loan.`);
      }
      const receipts = (await tx.query(`SELECT * FROM transactions WHERE id = ANY($1::int[]) ORDER BY id`, [ids])).rows;
      return { loan_code: loan.loan_code, status: after.status, closed_date: after.closed_date, quote, receipts };
    });
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err, 'Settlement error', 'Failed to settle the loan');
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
  let writtenAbs: string | null = null;
  try {
    const loanId = positiveId(req.params.id);
    const body = req.body ?? {};
    const doc_category = text(body.doc_category, 40) || 'PROMISSORY_NOTE';
    const title = text(body.title, 200);
    const file_name = text(body.file_name, 300) || 'scan.jpg';
    const mime_type = text(body.mime_type, 100) || 'image/jpeg';
    const data_base64 = body.data_base64;
    const notes = text(body.notes);

    if (!loanId) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    if (!data_base64 || typeof data_base64 !== 'string') {
      res.status(400).json({ error: 'Scanned document file payload is required.' });
      return;
    }

    const normalizedMime = mime_type.toLowerCase();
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
      .basename(file_name)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(-90);
    const safeLoanFolder = loan.loan_code.replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetFolder = path.join(uploadsDir, safeLoanFolder);
    fs.mkdirSync(targetFolder, { recursive: true });

    // Unique per upload, so two uploads never share (or overwrite) one file.
    const storedName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeFileName}`;
    const relPath = `${safeLoanFolder}/${storedName}`;
    writtenAbs = path.join(uploadsDir, relPath);
    fs.writeFileSync(writtenAbs, fileBuffer, { flag: 'wx' });

    const resolvedTitle = title || safeFileName;
    const inserted = await db.query<LoanDocumentRow>(
      `INSERT INTO loan_documents (
        loan_id, client_id, doc_category, title, file_name, mime_type, file_size, storage_rel_path, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING id, loan_id, client_id, doc_category, title, file_name, mime_type, file_size, notes, created_at`,
      [loanId, loan.client_id, doc_category.toUpperCase(), resolvedTitle, safeFileName, normalizedMime, fileBuffer.byteLength, relPath, notes]
    );
    writtenAbs = null; // committed: keep the file

    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    // The record was not saved: remove the file we just wrote so it does not become an orphan.
    if (writtenAbs) {
      try { fs.unlinkSync(writtenAbs); } catch { /* ignore */ }
    }
    sendError(res, err, 'Upload loan document error', 'Failed to store scanned document');
  }
});

app.get('/api/documents/:docId/file', async (req, res) => {
  try {
    const docId = positiveId(req.params.docId);
    const db = await getDb();
    const docRes = docId
      ? await db.query<LoanDocumentRow>(`SELECT * FROM loan_documents WHERE id = $1`, [docId])
      : { rows: [] as LoanDocumentRow[] };
    if (docRes.rows.length === 0 || !docRes.rows[0].storage_rel_path) {
      res.status(404).json({ error: 'Scanned document not found' });
      return;
    }

    const doc = docRes.rows[0];
    const absPath = resolveUploadPath(doc.storage_rel_path);
    if (!absPath || !fs.existsSync(absPath)) {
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
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(absPath).pipe(res);
  } catch (err) {
    sendError(res, err, 'Stream document error', 'Failed to stream scanned document');
  }
});

app.delete('/api/documents/:docId', async (req, res) => {
  try {
    const docId = positiveId(req.params.docId);
    if (!docId) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    const rel = await writeTransaction(async (tx) => {
      const docRes = await tx.query<LoanDocumentRow>(`SELECT storage_rel_path FROM loan_documents WHERE id = $1`, [docId]);
      if (docRes.rows.length === 0) throw new HttpError(404, 'Document not found');
      await tx.query(`DELETE FROM loan_documents WHERE id = $1`, [docId]);
      return docRes.rows[0].storage_rel_path;
    });
    // Only removes the file if no other document record still points to it.
    await removeUnreferencedFiles([rel]);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Delete document error', 'Failed to delete scanned document');
  }
});

app.delete('/api/loans/:id', async (req, res) => {
  try {
    const loanId = positiveId(req.params.id);
    if (!loanId) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    const paths = await writeTransaction(async (tx) => {
      const exists = await tx.query(`SELECT 1 FROM loans WHERE id = $1`, [loanId]);
      if (exists.rows.length === 0) throw new HttpError(404, 'Loan not found');
      const docs = await tx.query<LoanDocumentRow>(`SELECT storage_rel_path FROM loan_documents WHERE loan_id = $1`, [loanId]);
      await tx.query(`DELETE FROM loans WHERE id = $1`, [loanId]);
      return docs.rows.map((d) => d.storage_rel_path);
    });
    await removeUnreferencedFiles(paths);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 'Delete loan error', 'Failed to delete loan');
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

// Body-parser errors: answer in JSON so the app can show a clear message.
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'The upload is too large. Each file must be 25 MB or smaller.' });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'The request body is not valid JSON.' });
    return;
  }
  next(err);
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
