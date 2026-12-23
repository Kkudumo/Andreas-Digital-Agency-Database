-- 0061_audit_hash_chain: extend the existing append-only audit trail without rewriting it.
-- The chain is internal, uses a transaction-scoped append lock, and is included in ordinary public-schema backups.
-- Cryptographic tamper evidence is not immutability against a database owner: export independently signed checkpoints before production.
create table public.audit_chain_entries (
  chain_seq bigint primary key check (chain_seq > 0),
  audit_id bigint not null unique references public.audit_log(id),
  previous_hash bytea not null check (octet_length(previous_hash) = 32),
  entry_hash bytea not null check (octet_length(entry_hash) = 32),
  hash_version smallint not null default 1 check (hash_version = 1)
);
comment on table public.audit_chain_entries is 'Purpose: append-only derived SHA-256 integrity chain over the existing redacted audit log. No API table access. [class: confidential]';
alter table public.audit_chain_entries enable row level security;
revoke all on public.audit_chain_entries from public, anon, authenticated, service_role, ada_public_api;
insert into public.db_section_tables(table_name, section_key) values ('audit_chain_entries', 'identity_access');

-- Fixed versioned payload: timestamps are UTC epoch seconds, not session-dependent text.
-- The existing log contains redacted values only where its original recorder redacts them.
-- Store a digest only; do not replicate personal data or expose row references to clients.
create function public.audit_chain_hash_v1(p_seq bigint, p_prior bytea, p_row public.audit_log)
returns bytea language sql immutable strict set search_path = pg_catalog, pg_temp as $$
  select sha256(p_prior || convert_to(jsonb_build_array(
    'ada-audit-v1', p_seq, p_row.id, extract(epoch from p_row.occurred_at),
    p_row.actor_user_id, p_row.actor_staff_id, p_row.actor_ada_id, p_row.action,
    p_row.table_name, p_row.record_id, p_row.record_ada_id, p_row.record_institutional_id,
    p_row.old_data, p_row.new_data, p_row.changed_fields, p_row.reason, p_row.result
  )::text, 'UTF8'))
$$;
revoke execute on function public.audit_chain_hash_v1(bigint, bytea, public.audit_log) from public, anon, authenticated, service_role, ada_public_api;

-- Serialise appends, including rollback. Audit sequence allocation is separate from bigserial IDs,
-- whose order can differ from commit order. No exception handler may let an unchained audit row commit.
create function public.audit_chain_append(p_row public.audit_log) returns void
language plpgsql set search_path = pg_catalog, public, pg_temp as $$
declare
  v_seq bigint;
  v_prior bytea;
begin
  perform pg_advisory_xact_lock(72661061::bigint);
  select chain_seq, entry_hash into v_seq, v_prior from public.audit_chain_entries order by chain_seq desc limit 1;
  v_seq := coalesce(v_seq, 0) + 1;
  v_prior := coalesce(v_prior, decode(repeat('00', 32), 'hex'));
  insert into public.audit_chain_entries(chain_seq, audit_id, previous_hash, entry_hash)
  values (v_seq, p_row.id, v_prior, public.audit_chain_hash_v1(v_seq, v_prior, p_row));
end $$;
revoke execute on function public.audit_chain_append(public.audit_log) from public, anon, authenticated, service_role, ada_public_api;

create function public.audit_chain_on_insert() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  perform public.audit_chain_append(new);
  return null;
end $$;
revoke execute on function public.audit_chain_on_insert() from public, anon, authenticated, service_role, ada_public_api;
create trigger audit_chain_no_update before update or delete on public.audit_chain_entries for each row execute function public.audit_immutable();
create trigger audit_chain_no_truncate before truncate on public.audit_chain_entries for each statement execute function public.audit_immutable();

-- Backfill historical rows and attach the append trigger atomically, even when scripts/test-db.sh
-- applies individual statements. Production migration runner additionally wraps the entire file.
do $$
declare r public.audit_log;
begin
  lock table public.audit_log in share row exclusive mode;
  for r in select * from public.audit_log order by id loop
    perform public.audit_chain_append(r);
  end loop;
  create trigger audit_chain_after_insert after insert on public.audit_log for each row execute function public.audit_chain_on_insert();
end $$;

-- A snapshot-consistent integrity report, not a data-export endpoint. An independent checkpoint must
-- retain both final sequence and final digest outside this database to detect a privileged full rewrite.
create function public.audit_chain_verify() returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  with ordered as (
    select c.*, row_number() over (order by c.chain_seq) as expected_seq,
      lag(c.entry_hash, 1, decode(repeat('00', 32), 'hex')) over (order by c.chain_seq) as expected_prior,
      public.audit_chain_hash_v1(c.chain_seq, c.previous_hash, a) as computed_hash
    from public.audit_chain_entries c left join public.audit_log a on a.id = c.audit_id
  ), totals as (
    select count(*) as chained_rows,
      min(chain_seq) filter (where chain_seq <> expected_seq or previous_hash <> expected_prior
        or computed_hash is distinct from entry_hash) as first_bad_sequence
    from ordered
  ), logs as (select count(*) as audit_rows from public.audit_log)
  select jsonb_build_object('version', 1, 'valid', totals.first_bad_sequence is null and totals.chained_rows = logs.audit_rows,
    'audit_rows', logs.audit_rows, 'chained_rows', totals.chained_rows,
    'first_bad_sequence', totals.first_bad_sequence,
    'last_sequence', coalesce((select chain_seq from public.audit_chain_entries order by chain_seq desc limit 1), 0),
    'head_hash', coalesce((select encode(entry_hash, 'hex') from public.audit_chain_entries order by chain_seq desc limit 1), repeat('00', 32)))
  from totals cross join logs
$$;
revoke execute on function public.audit_chain_verify() from public, anon, authenticated, service_role, ada_public_api;
grant execute on function public.audit_chain_verify() to service_role;
comment on function public.audit_chain_verify() is 'Service-only integrity/checkpoint report. No audit row content. A true result is local consistency, not protection against a privileged rewrite.';
