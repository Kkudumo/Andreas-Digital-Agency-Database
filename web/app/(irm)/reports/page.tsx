import Link from 'next/link';
import { can, requireAccess } from '@/lib/access';
import { money } from '@/lib/db';
import { Empty, PageHead } from '@/components/ui';
import { REPORTS, range, runReportWithPeriod, isMonthEnd, windhoekToday, receivablesCorrectionWorkspace } from '@/lib/reports';
import { closeReceivables, requestReceivablesCorrection, approveReceivablesCorrection } from './actions';

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ report?: string; from?: string; to?: string; close?: string; correction?: string }> }) {
  const access = await requireAccess(); const sp = await searchParams;
  const spec = REPORTS.find((r) => r.key === sp.report) ?? REPORTS[0];
  const { from, to } = range(sp);
  const { data, error, period: closing } = await runReportWithPeriod(spec, from, to);
  const rows = data ?? [];
  const frozen = closing?.data;
  const canClose = spec.key === 'aging' && !closing?.error && !frozen && isMonthEnd(to) && to < windhoekToday() && can(access,'finance.approve') && can(access,'finance.view');
  const corrections = frozen && can(access,'finance.view') ? await receivablesCorrectionWorkspace(frozen.id) : null;
  const qs = `report=${spec.key}&from=${from}&to=${to}`;
  return (
    <>
      <PageHead title="Reports" sub="Live reports and locked month-end receivables, restricted to records you may read" />
      <nav className="row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', marginBottom: '1rem' }}>
        {REPORTS.map((r) => <Link key={r.key} className={r.key === spec.key ? 'primary' : ''} href={`/reports?report=${r.key}&from=${from}&to=${to}`}>{r.title}</Link>)}
      </nav>
      <section className="card">
        <h2>{spec.title}</h2>
        <p className="muted small">{spec.about}</p>
        {spec.key === 'aging' ? <div className="card" style={{marginBottom:'1rem', padding:'.8rem',borderColor:frozen?'#4b9f82':undefined}}>
          <strong>{closing?.error ? 'Period status unavailable' : frozen ? '🔒 Closed receivables snapshot' : 'Live receivables — not a historical snapshot'}</strong>
          <p className="muted small">{frozen ? 'Frozen as recorded at the Windhoek month-end cutoff. Only a separately approved, append-only restatement can revise the reported amount; the original remains preserved.' : 'Unless a month end has been closed, displayed amounts are today’s open balances re-bucketed by your selected date.'}</p>
          {frozen && <p className="small">Closed at: {new Date(frozen.closed_at).toLocaleString('en-GB',{timeZone:'Africa/Windhoek'})} CAT</p>}
          {sp.close === 'success' && frozen && <p>Period closed successfully.</p>}
          {sp.close === 'failed' && <p className="error">Could not close the period. Check authority, MFA, the selected month end and whether it is already closed.</p>}
          {canClose && <details><summary>Close this month’s receivables</summary>
            <p className="small">This freezes the report as recorded at cutoff. Original records cannot be edited or reopened. A correction requires separate finance and executive signatures. Review the records before closing.</p>
            <form action={closeReceivables}><input type="hidden" name="to" value={to} /><label>Reason<input name="reason" required maxLength={300} /></label><button type="submit">Confirm permanent reporting close</button></form>
          </details>}
          {corrections && <details style={{marginTop:'.8rem'}}><summary>Four-eyes receivables corrections</summary>
            <p className="small muted">An evidence-based correction to one original closed invoice requires a finance review and a different executive signer within 24 hours. No historical rows are rewritten.</p>
            {sp.correction==='failed'&&<p className="error">Correction action refused. Check authority, MFA, expiry, amount and current revision.</p>}
            {corrections.error ? <p className="error">Correction records unavailable.</p> : <>
              {can(access,'finance.create') && corrections.snapshots.length>0 && <form action={requestReceivablesCorrection}>
                <input type="hidden" name="to" value={to}/>
                <label>Closed invoice<select name="snapshot" required>{corrections.snapshots.map(s=><option value={s.id} key={s.id}>{s.client_name} · {s.invoice_id.slice(0,8)} · {money(s.balance,s.currency)} original</option>)}</select></label>
                <label>Proposed revised balance<input name="balance" type="number" min="0" step="0.01" required/></label>
                <label>Reason<input name="reason" maxLength={500} required/></label>
                <label>Evidence reference<input name="evidence" maxLength={500} required/></label>
                <button type="submit">Request scoped correction</button>
                <p className="small muted">Up to 100 visible closed invoices shown. No new balance is applied by submitting this request.</p>
              </form>}
              {corrections.requests.map(r=>{
                const snap=corrections.snapshots.find(s=>s.id===r.snapshot_id);
                const finance=r.approval_requests?.approval_decisions?.find(a=>a.note==='finance_review');
                const executive=r.approval_requests?.approval_decisions?.find(a=>a.note==='executive_approval');
                const expired=Date.parse(r.expires_at)<=Date.now();
                return <article className="card" key={r.id} style={{marginTop:'.6rem',padding:'.7rem'}}>
                  <strong>{snap?.client_name??'Closed invoice'} · {executive?'Applied':expired?'Expired':finance?'Awaiting executive':'Awaiting finance review'}</strong>
                  <p>{money(r.prior_balance,snap?.currency)} to {money(r.proposed_balance,snap?.currency)}</p>
                  <p className="small">{r.reason} · Evidence: {r.evidence_reference}</p>
                  <p className="small muted">Expires {new Date(r.expires_at).toLocaleString('en-GB',{timeZone:'Africa/Windhoek'})} CAT</p>
                  {!executive&&!expired&&!finance&&can(access,'finance.create')&&<form action={approveReceivablesCorrection}>
                    <input type="hidden" name="to" value={to}/><input type="hidden" name="request" value={r.id}/><input type="hidden" name="stage" value="finance_review"/><button type="submit">Confirm finance review</button>
                  </form>}
                  {!executive&&!expired&&finance&&can(access,'finance.approve')&&access.staff.id!==finance.approver_id&&access.staff.id!==r.requested_by&&<form action={approveReceivablesCorrection}>
                    <input type="hidden" name="to" value={to}/><input type="hidden" name="request" value={r.id}/><input type="hidden" name="stage" value="executive_approval"/><button type="submit">Approve and append restatement</button>
                  </form>}
                </article>;
              })}
            </>}
          </details>}
        </div> : null}
        <form method="get" className="row" style={{ gridTemplateColumns: 'repeat(2, 1fr) auto', alignItems: 'end' }}>
          <input type="hidden" name="report" value={spec.key} />
          {spec.ranged ? <>
            <label>From<input name="from" type="date" defaultValue={from} /></label>
            <label>To<input name="to" type="date" defaultValue={to} /></label>
            <button type="submit">Update</button>
          </> : spec.key === 'aging' ? <><label>As of date<input name="to" type="date" defaultValue={to} /></label><input type="hidden" name="from" value={from} /><button type="submit">Update</button></> : <span className="muted small">Shown as of today.</span>}
        </form>
        {error ? <p className="error">The report could not be produced.</p> : rows.length === 0 ? <Empty>Nothing to report for what you can see.</Empty> : (
          <>
            <div className="scroll"><table>
              <thead><tr>{spec.cols.map((c) => <th key={c.key} style={c.money ? { textAlign: 'right' } : undefined}>{c.head}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={i}>{spec.cols.map((c) => <td key={c.key} style={c.money ? { textAlign: 'right' } : undefined}>{c.money ? money(r[c.key], r.currency).replace(/^[A-Z]{3} /, '') : String(r[c.key] ?? '—')}</td>)}</tr>
              ))}</tbody>
            </table></div>
            <p style={{ marginTop: '.8rem' }}><a href={`/reports/csv?${qs}`}>Download CSV</a></p>
          </>
        )}
      </section>
    </>
  );
}
