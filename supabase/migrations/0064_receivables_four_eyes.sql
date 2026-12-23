-- 0064: scoped four-eyes restatement of one CLOSED receivables snapshot.
-- The requester records evidence and a proposed balance. A finance reviewer and a different
-- executive signer authorize it within 24h; the executive cannot be the requester.
-- Final approval immediately appends a new revision: no general unlock, no mutation of original history.
create table public.finance_receivables_correction_requests (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.finance_receivables_snapshots(id) on delete restrict,
  approval_request_id uuid not null unique references public.approval_requests(id) on delete restrict,
  prior_balance numeric(14,2) not null check(prior_balance>=0),
  proposed_balance numeric(14,2) not null check(proposed_balance>=0),
  reason text not null check(btrim(reason)<>''),
  evidence_reference text not null check(btrim(evidence_reference)<>''),
  requested_by uuid not null references public.staff(id),
  requested_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  check(prior_balance<>proposed_balance and expires_at>requested_at and expires_at<=requested_at+interval '24 hours')
);
create index finance_receivables_requests_snapshot_idx on public.finance_receivables_correction_requests(snapshot_id);
create index finance_receivables_requests_actor_idx on public.finance_receivables_correction_requests(requested_by);
comment on table public.finance_receivables_correction_requests is 'Purpose: scoped, expiring, evidence-based request to restate one frozen receivables amount. No mutation of the original report. [class: confidential]';

create table public.finance_receivables_restatements (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references public.finance_receivables_snapshots(id) on delete restrict,
  request_id uuid not null unique references public.finance_receivables_correction_requests(id) on delete restrict,
  revision_no integer not null check(revision_no>0),
  new_balance numeric(14,2) not null check(new_balance>=0),
  applied_at timestamptz not null default clock_timestamp(),
  unique(snapshot_id,revision_no)
);
comment on table public.finance_receivables_restatements is 'Purpose: append-only approved receivables restatements; current report uses latest revision. Original cutoff value remains forever. [class: confidential]';

alter table public.finance_receivables_correction_requests enable row level security;
alter table public.finance_receivables_restatements enable row level security;
revoke all on public.finance_receivables_correction_requests,public.finance_receivables_restatements from public,anon,authenticated,service_role,ada_public_api;
grant select on public.finance_receivables_correction_requests,public.finance_receivables_restatements to authenticated;
create policy correction_requests_visible on public.finance_receivables_correction_requests for select to authenticated using (public.has_permission('finance.view') and exists(select 1 from public.finance_receivables_snapshots s where s.id=snapshot_id));
create policy restatements_visible on public.finance_receivables_restatements for select to authenticated using (exists(select 1 from public.finance_receivables_snapshots s where s.id=snapshot_id));
do $$
declare t text;
begin
  foreach t in array array['finance_receivables_correction_requests','finance_receivables_restatements'] loop
    execute format('create trigger immutable_rows before update or delete on public.%I for each row execute function public.audit_immutable()',t);
    execute format('create trigger immutable_truncate before truncate on public.%I for each statement execute function public.audit_immutable()',t);
  end loop;
end $$;
select public.attach_audit('public.finance_receivables_correction_requests',array['prior_balance','proposed_balance','reason','evidence_reference']);
select public.attach_audit('public.finance_receivables_restatements',array['new_balance']);
insert into public.db_section_tables(table_name,section_key) values
 ('finance_receivables_correction_requests','finance'),('finance_receivables_restatements','finance');
-- One existing shared approval queue. The review may be made by the requester, but the wrapper requires
-- the second executive signer to be a different person from both requester and reviewer.
insert into public.approval_policies(kind,required_permission,allow_self_approval,self_approval_only_if_sole_approver,min_approvers,note)
values('receivables_restatement','finance.create',true,false,2,'Finance review plus a distinct executive signature; scope/time/MFA enforced by finance_approve_receivables_correction.');

-- Scope: one existing snapshot, one exact resulting amount, references, 24h.
create function public.finance_request_receivables_correction(p_snapshot uuid,p_new_balance numeric,p_reason text,p_evidence text)
returns uuid language plpgsql security definer set search_path = pg_catalog,public,pg_temp as $$
declare s public.finance_receivables_snapshots%rowtype; v_prior numeric; v_total numeric; v_id uuid:=gen_random_uuid(); v_approval uuid; v_class public.data_classification; v_month date; v_now timestamptz:=clock_timestamp();
begin
  if not public.has_permission('finance.view') or not public.has_permission('finance.create') or coalesce(auth.jwt()->>'aal','')<>'aal2' then
    raise exception 'finance access and verified MFA required' using errcode='42501'; end if;
  select * into s from public.finance_receivables_snapshots where id=p_snapshot for update;
  if not found or not public.can_view_invoice(s.invoice_id) then raise exception 'snapshot not found' using errcode='P0002'; end if;
  select coalesce((select r.new_balance from public.finance_receivables_restatements r where r.snapshot_id=s.id order by r.revision_no desc limit 1),s.balance),i.total
    into v_prior,v_total from public.invoices i where i.id=s.invoice_id;
  if p_new_balance is null or p_new_balance<>round(p_new_balance,2) or p_new_balance<0 or p_new_balance>v_total or p_new_balance=v_prior
    or coalesce(btrim(p_reason),'')='' or coalesce(btrim(p_evidence),'')='' or length(p_reason)>500 or length(p_evidence)>500 then
    raise exception 'enter a different valid amount, reason and evidence reference' using errcode='23514'; end if;
  select i.effective_classification,c.period_end into v_class,v_month from public.invoices i join public.finance_period_closes c on c.id=s.close_id where i.id=s.invoice_id;
  v_approval:=public.approval_open('receivables_restatement','finance_receivables_correction_requests',v_id,null,null,'finance.create',
    'Closed receivables correction for '||v_month::text,v_class);
  insert into public.finance_receivables_correction_requests(id,snapshot_id,approval_request_id,prior_balance,proposed_balance,reason,evidence_reference,requested_by,requested_at,expires_at)
  values(v_id,s.id,v_approval,v_prior,p_new_balance,p_reason,p_evidence,public.current_staff_id(),v_now,v_now+interval '24 hours');
  return v_id;
end $$;
revoke execute on function public.finance_request_receivables_correction(uuid,numeric,text,text) from public,anon,authenticated,service_role,ada_public_api;
grant execute on function public.finance_request_receivables_correction(uuid,numeric,text,text) to authenticated;

-- Approval number two applies one exact correction atomically. There is no access grant left behind.
create function public.finance_approve_receivables_correction(p_request uuid,p_stage text)
returns text language plpgsql security definer set search_path = pg_catalog,public,pg_temp as $$
declare r public.finance_receivables_correction_requests%rowtype; s public.finance_receivables_snapshots%rowtype;
  v_me uuid:=public.current_staff_id(); v_prior numeric; v_rev integer; v_reviewer uuid; v_gate text;
begin
  if p_stage is null or p_stage not in ('finance_review','executive_approval') or not public.has_permission('finance.view') or coalesce(auth.jwt()->>'aal','')<>'aal2'
     or (p_stage='finance_review' and not public.has_permission('finance.create'))
     or (p_stage='executive_approval' and not public.has_permission('finance.approve')) then
    raise exception 'authorized finance signer and verified MFA required' using errcode='42501'; end if;
  select * into r from public.finance_receivables_correction_requests where id=p_request for update;
  if not found then raise exception 'request not found' using errcode='P0002'; end if;
  select * into s from public.finance_receivables_snapshots where id=r.snapshot_id for update;
  if not found or not public.can_view_invoice(s.invoice_id) then raise exception 'request not found' using errcode='P0002'; end if;
  if r.expires_at<=clock_timestamp() then raise exception 'correction request expired' using errcode='23514'; end if;
  if exists(select 1 from public.finance_receivables_restatements rr where rr.request_id=r.id) then raise exception 'already applied' using errcode='23514'; end if;
  select coalesce((select rr.new_balance from public.finance_receivables_restatements rr where rr.snapshot_id=s.id order by rr.revision_no desc limit 1),s.balance),
    coalesce((select max(rr.revision_no) from public.finance_receivables_restatements rr where rr.snapshot_id=s.id),0)+1 into v_prior,v_rev;
  if v_prior<>r.prior_balance then raise exception 'underlying report revision changed; request a new correction' using errcode='23514'; end if;
  if p_stage='finance_review' then
    if exists(select 1 from public.approval_decisions a where a.request_id=r.approval_request_id and a.note='finance_review' and a.decision='approve') then raise exception 'already reviewed' using errcode='23514'; end if;
    v_gate:=public.approval_gate('receivables_restatement','finance_receivables_correction_requests',r.id,null,r.proposed_balance,r.requested_by,'finance.create',true,'finance_review');
    if v_gate<>'pending' then raise exception 'the shared policy must require two signers' using errcode='23514'; end if;
    return 'awaiting_executive';
  end if;
  select a.approver_id into v_reviewer from public.approval_decisions a where a.request_id=r.approval_request_id and a.note='finance_review' and a.decision='approve';
  if not found then raise exception 'finance review required first' using errcode='23514'; end if;
  if v_me=v_reviewer or v_me=r.requested_by then raise exception 'executive signer must be different from requester and finance reviewer' using errcode='42501'; end if;
  v_gate:=public.approval_gate('receivables_restatement','finance_receivables_correction_requests',r.id,null,r.proposed_balance,r.requested_by,'finance.create',true,'executive_approval');
  if v_gate<>'approved' then raise exception 'the shared policy has not reached its quorum' using errcode='23514'; end if;
  insert into public.finance_receivables_restatements(snapshot_id,request_id,revision_no,new_balance) values(s.id,r.id,v_rev,r.proposed_balance);
  perform public.approval_close('finance_receivables_correction_requests',r.id,'approved','Two distinct signatures; scoped restatement applied.');
  return 'applied';
end $$;
revoke execute on function public.finance_approve_receivables_correction(uuid,text) from public,anon,authenticated,service_role,ada_public_api;
grant execute on function public.finance_approve_receivables_correction(uuid,text) to authenticated;

-- Preserve the original snapshot and report the latest approved restatement if one exists.
create or replace function public.report_receivables_aging(p_as_of date default current_date)
returns table (client_id uuid, client_name text, currency char(3), not_due numeric, days_1_30 numeric, days_31_60 numeric, days_61_90 numeric, days_over_90 numeric, total numeric, invoices integer)
language sql stable set search_path = public, pg_temp as $$
  with closed as (select c.id from finance_period_closes c where c.period_end=p_as_of),
  open as (
    select s.client_id,s.client_name,s.currency,coalesce((select rr.new_balance from finance_receivables_restatements rr where rr.snapshot_id=s.id order by rr.revision_no desc limit 1),s.balance) as bal,coalesce(p_as_of-s.due_date,0) as late
    from finance_receivables_snapshots s join closed c on c.id=s.close_id
    union all
    select i.client_id,coalesce(i.client_name_snapshot,'(client)'),i.currency,invoice_balance(i.id),coalesce(p_as_of-i.due_date,0)
    from invoices i where current_staff_id() is not null and i.status in ('issued','partially_paid') and not exists(select 1 from closed)
  )
  select o.client_id,max(o.client_name),o.currency,
         coalesce(sum(o.bal) filter(where o.late<=0),0),coalesce(sum(o.bal) filter(where o.late between 1 and 30),0),
         coalesce(sum(o.bal) filter(where o.late between 31 and 60),0),coalesce(sum(o.bal) filter(where o.late between 61 and 90),0),
         coalesce(sum(o.bal) filter(where o.late>90),0),coalesce(sum(o.bal),0),count(*)::integer
  from open o where o.bal>0 group by o.client_id,o.currency order by sum(o.bal) desc,2
$$;
