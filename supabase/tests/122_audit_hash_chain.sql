-- Prove history is chained, app/API roles cannot forge it, and privileged tampering is detectable.
begin;
select tests.setup();
select tests.check('audit chain includes old and newly inserted audit rows', public.audit_chain_verify()->>'valid', 'true');
select tests.check('audit chain has at least one entry', (select (count(*) > 0)::text from public.audit_chain_entries), 'true');
select tests.check('audit chain denied to ordinary staff', tests.scalar('web_staff', 'select count(*) from public.audit_chain_entries'), 'ERR:42501');
select tests.check('audit chain denied even to CEO direct reads', tests.scalar('ceo', 'select count(*) from public.audit_chain_entries'), 'ERR:42501');
select tests.check('audit chain verifier denied to authenticated users', tests.scalar('ceo', 'select public.audit_chain_verify()::text'), 'ERR:42501');
select tests.check('audit chain verifier denied to anonymous role', tests.scalar_anon('select public.audit_chain_verify()::text'), 'ERR:42501');
select tests.check('public API cannot query the audit chain', has_table_privilege('ada_public_api','public.audit_chain_entries','SELECT')::text, 'false');
select tests.check('service may verify but cannot directly alter chain', (has_function_privilege('service_role','public.audit_chain_verify()','EXECUTE') and not has_table_privilege('service_role','public.audit_chain_entries','UPDATE'))::text, 'true');
select tests.check('audit chain cannot be altered even by owner', tests.try_owner($q$ update public.audit_chain_entries set entry_hash = decode(repeat('ff',32),'hex') $q$), 'ERR:42501');
select tests.check('audit chain cannot be deleted even by owner', tests.try_owner('delete from public.audit_chain_entries'), 'ERR:42501');
select tests.check('audit chain cannot be truncated even by owner', tests.try_owner('truncate public.audit_chain_entries'), 'ERR:42501');
select tests.try('ceo', $q$ update clients set notes = 'audit chain fixture change' where name = 'C_web' $q$);
select tests.check('audit chain remains valid after a business mutation', public.audit_chain_verify()->>'valid', 'true');
select tests.check('business audit mutation has corresponding chain entry', (select count(*)::text from public.audit_chain_entries c join public.audit_log a on a.id=c.audit_id where a.new_data->>'notes'='audit chain fixture change'), '1');
-- UTC-independent canonical hash under a changed session time zone.
set local timezone = 'Pacific/Auckland';
select tests.check('audit chain hash independent of session timezone', public.audit_chain_verify()->>'valid', 'true');
set local timezone = 'UTC';
-- Simulate a privileged attacker disabling the immutability trigger in this rollback-only fixture.
alter table public.audit_log disable trigger audit_no_update;
update public.audit_log set result='tampered' where id=(select min(audit_id) from public.audit_chain_entries);
select tests.check('audit chain detects modified historical payload', public.audit_chain_verify()->>'valid', 'false');
alter table public.audit_log enable trigger audit_no_update;
select tests.finish();
rollback;
