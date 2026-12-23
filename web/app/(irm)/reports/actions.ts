'use server';
import { redirect } from 'next/navigation';
import { can, requireAccess } from '@/lib/access';
import { call } from '@/lib/db';
import { validDate, isMonthEnd, windhoekToday } from '@/lib/reports';

export async function closeReceivables(form: FormData) {
  const access = await requireAccess();
  const to = String(form.get('to') ?? '');
  const reason = String(form.get('reason') ?? '').trim();
  const target = '/reports?report=aging&to=' + encodeURIComponent(validDate(to) ? to : windhoekToday());
  if (!can(access,'finance.approve') || !can(access,'finance.view') || !isMonthEnd(to) || to >= windhoekToday() || !reason || reason.length > 300) redirect(target+'&close=failed');
  const { data, error } = await call<string>('finance_close_receivables',{p_period_end:to,p_reason:reason});
  redirect(target+(data && !error?'&close=success':'&close=failed'));
}

const uuid = (value:string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const targetFor = (to:string) => '/reports?report=aging&to=' + encodeURIComponent(validDate(to) ? to : windhoekToday());
export async function requestReceivablesCorrection(form: FormData) {
  const access = await requireAccess(), to = String(form.get('to')??''), target=targetFor(to);
  const snapshot = String(form.get('snapshot')??''), raw = String(form.get('balance')??'').trim(), reason = String(form.get('reason')??'').trim(), evidence = String(form.get('evidence')??'').trim();
  if (!can(access,'finance.view') || !can(access,'finance.create') || !uuid(snapshot) || !/^\d{1,12}(\.\d{1,2})?$/.test(raw) || !reason || !evidence || reason.length>500 || evidence.length>500) redirect(target+'&correction=failed');
  const {data,error} = await call<string>('finance_request_receivables_correction',{p_snapshot:snapshot,p_new_balance:raw,p_reason:reason,p_evidence:evidence});
  redirect(target+(data&&!error?'&correction=requested':'&correction=failed'));
}
export async function approveReceivablesCorrection(form:FormData) {
  const access=await requireAccess(), to=String(form.get('to')??''), target=targetFor(to), request=String(form.get('request')??''), stage=String(form.get('stage')??'');
  if (!can(access,'finance.view') || !uuid(request) || (stage!=='finance_review'&&stage!=='executive_approval') || !can(access,stage==='finance_review'?'finance.create':'finance.approve')) redirect(target+'&correction=failed');
  const {data,error}=await call<string>('finance_approve_receivables_correction',{p_request:request,p_stage:stage});
  redirect(target+(data && !error?'&correction=recorded':'&correction=failed'));
}
