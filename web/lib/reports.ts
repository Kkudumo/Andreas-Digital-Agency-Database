import { call } from '@/lib/db';
import { createClient } from '@/lib/supabase/server';

export type ReportKey = 'aging' | 'revenue' | 'expenses' | 'profitability' | 'pipeline';
type Col = { key: string; head: string; money?: boolean };
export type ReportSpec = { key: ReportKey; title: string; about: string; fn: string; ranged: boolean; cols: Col[] };

export const REPORTS: ReportSpec[] = [
  { key: 'aging', title: 'Receivables aging', fn: 'report_receivables_aging', ranged: false,
    about: 'Choose a date. Closed month ends use frozen receivables; otherwise this shows live balances re-bucketed by the selected date, not a historical balance.',
    cols: [{ key: 'client_name', head: 'Client' }, { key: 'currency', head: 'Cur.' }, { key: 'not_due', head: 'Not due', money: true }, { key: 'days_1_30', head: '1–30', money: true }, { key: 'days_31_60', head: '31–60', money: true }, { key: 'days_61_90', head: '61–90', money: true }, { key: 'days_over_90', head: '90+', money: true }, { key: 'total', head: 'Total', money: true }, { key: 'invoices', head: 'Invoices' }] },
  { key: 'revenue', title: 'Revenue by month', fn: 'report_revenue', ranged: true,
    about: 'Invoiced (issued invoices), credited (issued credit notes) and received (payments) per month.',
    cols: [{ key: 'month', head: 'Month' }, { key: 'currency', head: 'Cur.' }, { key: 'invoiced', head: 'Invoiced', money: true }, { key: 'credited', head: 'Credited', money: true }, { key: 'net_invoiced', head: 'Net invoiced', money: true }, { key: 'received', head: 'Received', money: true }] },
  { key: 'expenses', title: 'Expenses by category', fn: 'report_expenses', ranged: true,
    about: 'Approved and paid expenses per month and category. Drafts and rejected bills are not costs.',
    cols: [{ key: 'month', head: 'Month' }, { key: 'category', head: 'Category' }, { key: 'currency', head: 'Cur.' }, { key: 'bills', head: 'Bills' }, { key: 'total', head: 'Total', money: true }, { key: 'paid', head: 'Paid', money: true }, { key: 'unpaid', head: 'Unpaid', money: true }] },
  { key: 'profitability', title: 'Project profitability', fn: 'report_project_profitability', ranged: false,
    about: 'Invoiced revenue (net of tax and credit notes) against approved and paid expenses, per project. Invoices of no project are not counted.',
    cols: [{ key: 'project_ada_id', head: 'Project ID' }, { key: 'project_name', head: 'Project' }, { key: 'currency', head: 'Cur.' }, { key: 'invoiced', head: 'Invoiced', money: true }, { key: 'credited', head: 'Credited', money: true }, { key: 'cost', head: 'Cost', money: true }, { key: 'margin', head: 'Margin', money: true }] },
  { key: 'pipeline', title: 'Pipeline', fn: 'report_pipeline', ranged: true,
    about: 'Leads and quotes created in the period, by status and division.',
    cols: [{ key: 'stage', head: 'Stage' }, { key: 'status', head: 'Status' }, { key: 'division', head: 'Division' }, { key: 'currency', head: 'Cur.' }, { key: 'n', head: 'Count' }, { key: 'value', head: 'Value', money: true }] },
];

export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const windhoekToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Windhoek', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const validDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && iso(new Date(v)) === v);
export const isMonthEnd = (v: string) => validDate(v) && new Date(Date.parse(v)+864e5).getUTCDate() === 1;
export async function receivablesClose(date: string) {
  const db = await createClient();
  return db.from('finance_period_closes').select('id,period_end,cutoff_exclusive,closed_at').eq('period_end',date).maybeSingle();
}
export function range(sp: { from?: string; to?: string }) {
  const to = validDate(sp.to) ? sp.to! : windhoekToday();
  const from = validDate(sp.from) ? sp.from! : iso(new Date(Date.now() - 180 * 864e5));
  return { from, to };
}

export async function runReport(spec: ReportSpec, from: string, to: string) {
  return call<Record<string, any>[]>(spec.fn, spec.key === 'aging' ? { p_as_of: to } : spec.ranged ? { p_from: from, p_to: to } : {});
}

/** A close may commit between the status read and the report call. Re-read once if it did;
 * original closes are immutable, so this prevents labeling a live result as frozen. */
export async function runReportWithPeriod(spec:ReportSpec,from:string,to:string) {
  if(spec.key!=='aging') return {...await runReport(spec,from,to),period:null};
  const before=await receivablesClose(to);
  let report=await runReport(spec,from,to);
  const after=await receivablesClose(to);
  if(before.error||after.error) return {data:null,error:{message:'Unable to verify period status'},period:after};
  if(before.data?.id!==after.data?.id) report=await runReport(spec,from,to);
  return {...report,period:after};
}

/** RFC 4180 CSV; cells that could be read as a spreadsheet formula are prefixed so they stay text. */
export function toCsv(spec: ReportSpec, rows: Record<string, any>[]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [spec.cols.map((c) => cell(c.head)).join(','), ...rows.map((r) => spec.cols.map((c) => cell(r[c.key])).join(','))].join('\r\n') + '\r\n';
}

export type ReceivableSnapshot = { id:string; invoice_id:string; client_name:string; balance:number|string; currency:string; finance_receivables_restatements?: {new_balance:number|string;revision_no:number}[] };
export type CorrectionRequest = { id:string; snapshot_id:string; prior_balance:number|string; proposed_balance:number|string; reason:string; evidence_reference:string; requested_by:string; expires_at:string; approval_requests?: {approval_decisions?: {note:string;approver_id:string;decided_at:string}[]} | null };
export async function receivablesCorrectionWorkspace(closeId: string) {
  const db = await createClient();
  const snap = await db.from('finance_receivables_snapshots').select('id,invoice_id,client_name,balance,currency,finance_receivables_restatements(new_balance,revision_no)').eq('close_id',closeId).order('client_name').limit(100);
  const snapshots = (snap.data ?? []) as ReceivableSnapshot[];
  if (snap.error || snapshots.length === 0) return {snapshots, requests:[] as unknown as CorrectionRequest[],error:!!snap.error};
  const req = await db.from('finance_receivables_correction_requests').select('id,snapshot_id,prior_balance,proposed_balance,reason,evidence_reference,requested_by,expires_at,approval_requests(approval_decisions(note,approver_id,decided_at))').in('snapshot_id',snapshots.map(s=>s.id)).order('requested_at',{ascending:false}).limit(100);
  return {snapshots,requests:(req.data??[]) as unknown as CorrectionRequest[],error:!!req.error};
}
