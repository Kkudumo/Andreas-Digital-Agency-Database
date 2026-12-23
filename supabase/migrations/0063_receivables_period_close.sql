-- 0063: append-only receivables month-end reporting close, using Africa/Windhoek cutoffs.
-- This is a snapshot of records AS RECORDED by the cutoff, not a retroactive reconstruction of undocumented events.
-- Later payments, credits, releases, cancellations and identity changes do not alter the closed figures.
-- No reopen/delete/update RPC is exposed: future restatement must be a separately approved append-only revision.
create table public.finance_period_closes (
  id uuid primary key default gen_random_uuid(),
  period_end date not null unique,
  cutoff_exclusive timestamptz not null,
  closed_at timestamptz not null default clock_timestamp(),
  closed_by uuid not null references public.staff(id),
  reason text not null check (btrim(reason) <> ''),
  check (closed_at >= cutoff_exclusive)
);
create index finance_period_closes_actor_idx on public.finance_period_closes(closed_by);
comment on table public.finance_period_closes is 'Purpose: an immutable receivables reporting close in Africa/Windhoek; one per month end. [class: confidential]';
create table public.finance_receivables_snapshots (
  id uuid primary key default gen_random_uuid(),
  close_id uuid not null references public.finance_period_closes(id) on delete restrict,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  client_id uuid not null references public.clients(id) on delete restrict,
  client_name text not null,
  currency char(3) not null,
  due_date date,
  balance numeric(14,2) not null check(balance > 0),
  unique(close_id,invoice_id)
);
create index finance_receivables_snapshots_invoice_idx on public.finance_receivables_snapshots(invoice_id);
create index finance_receivables_snapshots_client_idx on public.finance_receivables_snapshots(client_id);
comment on table public.finance_receivables_snapshots is 'Purpose: one immutable open invoice amount as recorded at the month-end cutoff. Caller visibility follows the current invoice access policy. [class: confidential]';
comment on column public.finance_receivables_snapshots.client_name is 'SNAPSHOT: invoice client name as recorded at the closed reporting cutoff. Not an identity field.';
alter table public.finance_period_closes enable row level security;
alter table public.finance_receivables_snapshots enable row level security;
revoke all on public.finance_period_closes, public.finance_receivables_snapshots from public, anon, authenticated, service_role, ada_public_api;
grant select(id,period_end,cutoff_exclusive,closed_at) on public.finance_period_closes to authenticated;
grant select on public.finance_receivables_snapshots to authenticated;
create policy finance_period_closes_view on public.finance_period_closes for select to authenticated using (public.has_permission_anywhere('invoices.view'));
create policy finance_receivables_snapshots_view on public.finance_receivables_snapshots for select to authenticated using (public.can_view_invoice(invoice_id));
create trigger finance_period_closes_no_update before update or delete on public.finance_period_closes for each row execute function public.audit_immutable();
create trigger finance_period_closes_no_truncate before truncate on public.finance_period_closes for each statement execute function public.audit_immutable();
create trigger finance_receivables_snapshots_no_update before update or delete on public.finance_receivables_snapshots for each row execute function public.audit_immutable();
create trigger finance_receivables_snapshots_no_truncate before truncate on public.finance_receivables_snapshots for each statement execute function public.audit_immutable();
select public.attach_audit('public.finance_period_closes',array['reason']);
select public.attach_audit('public.finance_receivables_snapshots',array['balance','client_name']);
insert into public.db_section_tables(table_name,section_key) values ('finance_period_closes','finance'),('finance_receivables_snapshots','finance');

-- Caller must be an organization-wide finance approver in an MFA-authenticated session.
-- The snapshot is saved once; the month date and exclusive cutoff are independent of database/session timezone.
-- Allocation and release event timestamps distinguish later settlement from month-end settlement.
create function public.finance_close_receivables(p_period_end date,p_reason text)
returns uuid language plpgsql security definer set search_path = pg_catalog,public,pg_temp as $$
declare close_id uuid; cutoff timestamptz;
begin
  if not public.has_permission('finance.approve') or not public.has_permission('finance.view')
     or coalesce(auth.jwt()->>'aal','') <> 'aal2' then
    raise exception 'finance approval and verified MFA are required' using errcode='42501';
  end if;
  if p_period_end is null or p_period_end <> (date_trunc('month',p_period_end::timestamp)+interval '1 month - 1 day')::date
     or coalesce(btrim(p_reason),'')='' then raise exception 'a completed month end and reason are required' using errcode='23514'; end if;
  cutoff := ((p_period_end+1)::timestamp at time zone 'Africa/Windhoek');
  if cutoff > clock_timestamp() then raise exception 'the reporting period has not ended' using errcode='23514'; end if;
  -- Serializes close attempts. Unique date also protects against any accidental concurrent duplicate.
  perform pg_advisory_xact_lock(72661063::bigint);
  if exists(select 1 from public.finance_period_closes c where c.period_end=p_period_end) then
    raise exception 'this receivables period is already closed' using errcode='23514';
  end if;
  insert into public.finance_period_closes(period_end,cutoff_exclusive,closed_by,reason)
  values(p_period_end,cutoff,public.current_staff_id(),p_reason) returning id into close_id;
  -- A single INSERT ... SELECT uses one MVCC view of all relevant ledger rows.
  insert into public.finance_receivables_snapshots(close_id,invoice_id,client_id,client_name,currency,due_date,balance)
  select close_id,i.id,i.client_id,coalesce(i.client_name_snapshot,'(client)'),i.currency,i.due_date,amounts.balance
  from public.invoices i
  cross join lateral (
    select i.total
      - coalesce((select sum(a.amount) from public.payment_allocations a join public.payments p on p.id=a.payment_id
          where a.invoice_id=i.id and a.allocated_at<cutoff and (a.released_at is null or a.released_at>=cutoff)
            and p.received_on<=p_period_end and p.created_at<cutoff
            and not exists(select 1 from public.payment_reversals r where r.payment_id=p.id and r.kind='reversal' and r.status='approved' and r.decided_at<cutoff)),0)
      - coalesce((select sum(a.amount) from public.credit_note_allocations a join public.credit_notes c on c.id=a.credit_note_id
          where a.invoice_id=i.id and a.allocated_at<cutoff and (a.released_at is null or a.released_at>=cutoff)
            and c.issued_at<cutoff and c.issue_date<=p_period_end and (c.cancelled_at is null or c.cancelled_at>=cutoff)),0) as balance
  ) amounts
  where i.issued_at<cutoff and i.issue_date<=p_period_end
    and (i.cancelled_at is null or i.cancelled_at>=cutoff)
    and amounts.balance>0;
  return close_id;
end $$;
revoke execute on function public.finance_close_receivables(date,text) from public,anon,authenticated,service_role,ada_public_api;
grant execute on function public.finance_close_receivables(date,text) to authenticated;

-- For closed dates, use the immutable version. For unclosed dates, preserve the existing live re-bucketing report semantics.
create or replace function public.report_receivables_aging(p_as_of date default current_date)
returns table (client_id uuid, client_name text, currency char(3), not_due numeric, days_1_30 numeric, days_31_60 numeric, days_61_90 numeric, days_over_90 numeric, total numeric, invoices integer)
language sql stable set search_path = public, pg_temp as $$
  with closed as (select c.id from finance_period_closes c where c.period_end=p_as_of),
  open as (
    select s.client_id,s.client_name,s.currency,s.balance as bal,coalesce(p_as_of-s.due_date,0) as late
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
