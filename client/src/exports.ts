import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  BootstrapData,
  ClientSummary,
  ComputedLoan,
  LedgerEntry,
  TransactionItem,
} from './types';
import { formatPlainDate } from './api';

function pdfMoney(amount: number, currencySymbol = '₹'): string {
  const num = Number(amount || 0);
  const locale = currencySymbol === '₹' ? 'en-IN' : 'en-US';
  // Built-in PDF Helvetica uses WinAnsi encoding; 'Rs.' renders cleanly across all PDF viewers
  const prefix = currencySymbol === '₹' ? 'Rs. ' : currencySymbol;
  return `${prefix}${num.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function deliverPdf(doc: jsPDF, filename: string, shareTitle: string, mode: 'download' | 'share') {
  if (mode === 'share') {
    try {
      if (Capacitor.isNativePlatform()) {
        const dataUri = doc.output('datauristring');
        const base64 = dataUri.split(',')[1];
        const saved = await Filesystem.writeFile({
          path: filename,
          data: base64,
          directory: Directory.Cache,
        });
        await Share.share({
          title: shareTitle,
          text: shareTitle,
          url: saved.uri,
          dialogTitle: 'Share PDF Document',
        });
        return;
      }

      const blob = doc.output('blob');
      const file = new File([blob], filename, { type: 'application/pdf' });
      if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: shareTitle,
          text: shareTitle,
          files: [file],
        });
        return;
      }
    } catch {
      // Fall back to direct download if user cancels or platform lacks file share
    }
  }
  doc.save(filename);
}

export async function generatePaymentReceiptPdf(
  tx: TransactionItem,
  loan: ComputedLoan | undefined,
  settings: Record<string, string>,
  mode: 'download' | 'share' = 'download'
): Promise<void> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const sym = settings.currency_symbol || '₹';
  const bizName = settings.business_name || 'LendFlow Finance';
  const lenderName = settings.lender_name || 'Authorized Lender';
  const lenderPhone = settings.lender_phone || '';

  // Header Banner
  doc.setFillColor(0, 0, 0); // brand black
  doc.rect(0, 0, 595, 108, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text(bizName, 44, 48);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(255, 187, 0);
  doc.text(`Lender: ${lenderName}${lenderPhone ? `  |  Contact: ${lenderPhone}` : ''}`, 44, 68);
  doc.text('OFFICIAL LOAN TRANSACTION RECEIPT', 44, 86);

  // Receipt Badge right side
  doc.setFillColor(255, 187, 0);
  doc.roundedRect(390, 28, 162, 54, 8, 8, 'F');
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(tx.receipt_no, 404, 50);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Date: ${formatPlainDate(tx.tx_date)}`, 404, 68);

  // Client & Loan Info Box
  doc.setDrawColor(229, 229, 229);
  doc.setFillColor(250, 250, 250);
  doc.roundedRect(44, 132, 507, 92, 8, 8, 'FD');

  doc.setTextColor(115, 115, 115);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('BORROWER / CLIENT', 60, 154);
  doc.text('LOAN REFERENCE', 320, 154);

  doc.setTextColor(0, 0, 0);
  doc.setFontSize(12);
  doc.text(tx.client_name || loan?.client_name || 'Client', 60, 174);
  doc.text(tx.loan_code || loan?.loan_code || `Loan #${tx.loan_id}`, 320, 174);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(82, 82, 82);
  doc.text(`Phone: ${tx.client_phone || loan?.client_phone || '—'}`, 60, 194);
  if (loan) {
    doc.text(
      `Terms: ${loan.monthly_interest_rate}% / mo (${loan.interest_type === 'REDUCING' ? 'Reducing' : 'Fixed'}) • ${loan.loan_category}`,
      320,
      194
    );
  }
  doc.text(`Payment Mode: ${tx.payment_mode.replace('_', ' ')}${tx.reference_no ? ` (Ref: ${tx.reference_no})` : ''}`, 60, 211);

  // Breakdown Table
  let y = 252;
  doc.setFillColor(242, 242, 242);
  doc.rect(44, y, 507, 30, 'F');
  doc.setTextColor(64, 64, 64);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('DESCRIPTION', 60, y + 19);
  doc.text('AMOUNT', 535, y + 19, { align: 'right' });

  y += 30;
  const rows: Array<[string, string]> = [];
  if (tx.tx_type === 'DISBURSEMENT' || tx.tx_type === 'TOP_UP') {
    rows.push([
      tx.tx_type === 'DISBURSEMENT' ? 'Principal Loan Amount Disbursed' : 'Additional Principal Top-Up Disbursed',
      pdfMoney(tx.principal_component, sym),
    ]);
  } else {
    rows.push(['Monthly Interest Component Received', pdfMoney(tx.interest_component, sym)]);
    rows.push(['Principal Repayment / Reduction Component', pdfMoney(tx.principal_component, sym)]);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(0, 0, 0);
  for (const [label, val] of rows) {
    doc.line(44, y, 551, y);
    doc.text(label, 60, y + 22);
    doc.text(val, 535, y + 22, { align: 'right' });
    y += 34;
  }

  // Total Bar
  doc.setFillColor(255, 248, 229);
  doc.setDrawColor(255, 187, 0);
  doc.rect(44, y, 507, 38, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(18, 29, 233);
  const totalLabel =
    tx.tx_type === 'DISBURSEMENT' || tx.tx_type === 'TOP_UP'
      ? 'TOTAL AMOUNT DISBURSED'
      : tx.tx_type === 'WAIVER'
      ? 'TOTAL AMOUNT WAIVED'
      : 'TOTAL PAYMENT RECEIVED';
  doc.text(totalLabel, 60, y + 24);
  doc.text(pdfMoney(tx.total_amount, sym), 535, y + 24, { align: 'right' });

  y += 58;

  // Balance After Transaction
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 212);
  doc.roundedRect(44, y, 507, 54, 6, 6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(64, 64, 64);
  doc.text('PRINCIPAL BALANCE AFTER THIS TRANSACTION:', 60, y + 23);
  doc.setFontSize(12);
  doc.setTextColor(0, 0, 0);
  doc.text(pdfMoney(tx.balance_principal_after, sym), 535, y + 23, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(115, 115, 115);
  doc.text(
    tx.notes ? `Remarks: ${tx.notes}` : 'Remarks: Recorded in LendFlow Client Ledger.',
    60,
    y + 41
  );

  // Footer
  doc.setDrawColor(229, 229, 229);
  doc.line(44, 760, 551, 760);
  doc.setFontSize(8.5);
  doc.setTextColor(163, 163, 163);
  doc.text(`Computer-generated receipt from ${bizName} (LendFlow LMS).`, 44, 778);
  doc.text(`Authorized Signatory: ${lenderName}`, 551, 778, { align: 'right' });

  await deliverPdf(
    doc,
    `${tx.receipt_no}_${(tx.client_name || 'Client').replace(/\s+/g, '_')}.pdf`,
    `Payment Receipt ${tx.receipt_no}`,
    mode
  );
}

export async function generateClientLedgerPdf(
  client: ClientSummary,
  loans: ComputedLoan[],
  ledger: LedgerEntry[],
  settings: Record<string, string>,
  mode: 'download' | 'share' = 'download'
): Promise<void> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const sym = settings.currency_symbol || '₹';
  const bizName = settings.business_name || 'LendFlow Finance';

  doc.setFillColor(0, 0, 0);
  doc.rect(0, 0, 595, 92, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(`${bizName} — Client Account Statement`, 40, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(163, 163, 163);
  doc.text(
    `Client: ${client.full_name} (${client.code})  |  Phone: ${client.phone}  |  Active Loans: ${loans.filter((l) => l.status === 'ACTIVE').length}`,
    40,
    64
  );

  const activeLoans = loans.filter((l) => l.status === 'ACTIVE');
  const prinOut = activeLoans.reduce((s, l) => s + l.principal_outstanding, 0);
  const intUnpaid = activeLoans.reduce((s, l) => s + l.accrued_interest_unpaid, 0);
  const totalOut = prinOut + intUnpaid;

  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(229, 229, 229);
  doc.roundedRect(40, 108, 515, 52, 6, 6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(82, 82, 82);
  doc.text(`Principal Outstanding: ${pdfMoney(prinOut, sym)}`, 54, 130);
  doc.text(`Unpaid Interest: ${pdfMoney(intUnpaid, sym)}`, 245, 130);
  doc.setTextColor(18, 29, 233);
  doc.text(`Total Receivable: ${pdfMoney(totalOut, sym)}`, 405, 130);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(115, 115, 115);
  doc.text(
    `Address: ${client.address || '—'}   |   PAN: ${client.pan_number || '—'}   |   CIBIL: ${
      client.cibil_score >= 300 ? `${client.cibil_score} (${client.cibil_band})` : 'Unchecked'
    }`,
    54,
    148
  );

  let y = 178;
  const drawTableHeader = (topY: number) => {
    doc.setFillColor(242, 242, 242);
    doc.rect(40, topY, 515, 24, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(64, 64, 64);
    doc.text('DATE', 46, topY + 15);
    doc.text('LOAN', 108, topY + 15);
    doc.text('PARTICULARS', 156, topY + 15);
    doc.text('DEBIT (+)', 390, topY + 15, { align: 'right' });
    doc.text('CREDIT (-)', 465, topY + 15, { align: 'right' });
    doc.text('BALANCE', 548, topY + 15, { align: 'right' });
  };

  drawTableHeader(y);
  y += 24;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  for (const row of ledger) {
    if (y > 770) {
      doc.addPage();
      y = 44;
      drawTableHeader(y);
      y += 24;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }
    doc.setDrawColor(242, 242, 242);
    doc.line(40, y + 20, 555, y + 20);
    doc.setTextColor(0, 0, 0);
    doc.text(row.date, 46, y + 14);
    doc.text(row.loan_code, 108, y + 14);
    const shortPart =
      row.particulars.length > 42 ? `${row.particulars.slice(0, 40)}...` : row.particulars;
    doc.text(shortPart, 156, y + 14);
    doc.text(row.debit > 0 ? pdfMoney(row.debit, sym) : '—', 390, y + 14, { align: 'right' });
    doc.text(row.credit > 0 ? pdfMoney(row.credit, sym) : '—', 465, y + 14, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(pdfMoney(row.running_total, sym), 548, y + 14, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    y += 22;
  }

  await deliverPdf(
    doc,
    `Statement_${client.code}_${client.full_name.replace(/\s+/g, '_')}.pdf`,
    `Client Ledger Statement — ${client.full_name}`,
    mode
  );
}

export function exportPortfolioToExcel(data: BootstrapData): void {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Client Outstanding Balances
  const clientsSheetData = data.clients.map((c) => ({
    'Client Code': c.code,
    'Client Name': c.full_name,
    Phone: c.phone,
    PAN: c.pan_number || '—',
    'CIBIL Score': c.cibil_score >= 300 ? c.cibil_score : 'Unchecked',
    'CIBIL Band': c.cibil_band || 'UNCHECKED',
    'Bureau Total Loans': c.cibil_report?.total_loans_count ?? '—',
    'Bureau Active Loans': c.cibil_report?.active_accounts ?? '—',
    'Bureau Closed Loans': c.cibil_report?.closed_accounts ?? '—',
    'Bureau Total Loan Amt': c.cibil_report?.total_sanctioned_amount ?? '—',
    'Bureau Late Payments (36m)': c.cibil_report?.total_late_payments_count ?? '—',
    'Credit Enquiries (6m / Total)': c.cibil_report
      ? `${c.cibil_report.enquiries_last_6m} / ${c.cibil_report.total_enquiries_count}`
      : '—',
    'Active Loans (In Book)': c.active_loans_count,
    'Total Principal Borrowed': c.principal_borrowed,
    'Secured Principal Out': c.secured_principal_outstanding,
    'Unsecured Principal Out': c.unsecured_principal_outstanding,
    'Principal Outstanding': c.principal_outstanding,
    'Unpaid Accrued Interest': c.unpaid_interest,
    'Total Balance Outstanding': c.total_outstanding,
    'Lifetime Interest Paid': c.total_interest_paid,
    'Next Due Date': c.next_due_date || '—',
    Status: c.has_overdue ? 'OVERDUE / DUE TODAY' : c.active_loans_count > 0 ? 'CURRENT' : 'SETTLED',
    'ID / Reference': c.id_proof_ref,
    Address: c.address,
  }));
  const wsClients = XLSX.utils.json_to_sheet(clientsSheetData);
  XLSX.utils.book_append_sheet(wb, wsClients, 'Client Balances');

  // Sheet 2: All Loans Register
  const loansSheetData = data.loans.map((l) => ({
    'Loan Code': l.loan_code,
    Client: l.client_name || '',
    Phone: l.client_phone || '',
    'Security Category': l.loan_category,
    'Asset Type': l.asset_type,
    'Property / Asset ID': l.property_identifier || '—',
    'Appraised Collateral Value': l.collateral_value,
    'Current LTV (%)': l.loan_category === 'SECURED' ? l.current_ltv_pct : 0,
    'Max Policy LTV (%)': l.loan_category === 'SECURED' ? l.ltv_limit_percent : 0,
    'CIBIL @ Disbursement': l.cibil_score_at_disbursement || '—',
    Status: l.status,
    'Health Status': l.health_status,
    'Disbursement Date': l.disbursement_date,
    'Principal Disbursed': l.principal_disbursed,
    'Principal Outstanding': l.principal_outstanding,
    'Monthly Rate (%)': l.monthly_interest_rate,
    'Annual Equiv (%)': l.annual_interest_rate,
    'Interest Basis': l.interest_type,
    'Unpaid Accrued Interest': l.accrued_interest_unpaid,
    'Total Outstanding': l.total_outstanding,
    'Total Interest Collected': l.total_interest_paid,
    'Next Due Date': l.next_due_date || '—',
    'Target Maturity': l.maturity_date || '—',
    'Scanned Documents': l.documents_count ?? 0,
    Collateral: l.collateral_note,
  }));
  const wsLoans = XLSX.utils.json_to_sheet(loansSheetData);
  XLSX.utils.book_append_sheet(wb, wsLoans, 'Loans Register');

  // Sheet 3: Transactions & Receipts
  const txSheetData = data.transactions.map((t) => ({
    'Receipt No': t.receipt_no,
    Date: t.tx_date,
    Type: t.tx_type,
    'Loan Code': t.loan_code || '',
    Client: t.client_name || '',
    'Total Amount': t.total_amount,
    'Interest Component': t.interest_component,
    'Principal Component': t.principal_component,
    'Principal Balance After': t.balance_principal_after,
    'Payment Mode': t.payment_mode,
    Reference: t.reference_no,
    Notes: t.notes,
  }));
  const wsTxs = XLSX.utils.json_to_sheet(txSheetData);
  XLSX.utils.book_append_sheet(wb, wsTxs, 'Transactions Ledger');

  // Sheet 4: Reminders & Dues
  const remSheetData = data.reminders.map((r) => ({
    Category: r.category,
    Client: r.client_name,
    Phone: r.client_phone,
    'Loan Code': r.loan_code,
    'Due Date': r.due_date,
    'Amount Due': r.amount_due,
    'Principal Outstanding': r.principal_outstanding,
    'Days Overdue': r.days_overdue,
    'Days Until Due': r.days_until_due,
    Details: r.message,
  }));
  const wsRem = XLSX.utils.json_to_sheet(remSheetData);
  XLSX.utils.book_append_sheet(wb, wsRem, 'Reminders & Dues');

  XLSX.writeFile(wb, `LendFlow_Portfolio_${data.today}.xlsx`);
}

export function exportClientLedgerToExcel(
  client: ClientSummary,
  ledger: LedgerEntry[]
): void {
  const wb = XLSX.utils.book_new();
  const rows = ledger.map((r) => ({
    Date: r.date,
    'Loan Code': r.loan_code,
    Type: r.entry_type,
    Particulars: r.particulars,
    'Receipt No': r.receipt_no,
    Mode: r.payment_mode,
    'Debit (+)': r.debit,
    'Credit (-)': r.credit,
    'Running Principal': r.running_principal,
    'Running Unpaid Interest': r.running_interest,
    'Total Running Balance': r.running_total,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Client Ledger');
  XLSX.writeFile(wb, `Client_Ledger_${client.code}_${client.full_name.replace(/\s+/g, '_')}.xlsx`);
}
