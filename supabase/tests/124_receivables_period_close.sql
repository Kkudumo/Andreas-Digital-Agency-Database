begin;
select tests.setup();
select tests.setup_hr();
select tests.bank_account('nad');
select tests.finance_world();
select tests.issued_invoice('close','client:abc',1000);
create function tests.period_end() returns date language sql stable as $$
 select (date_trunc('month',now() at time zone 'Africa/Windhoek')::date-1)
$$;
-- Move a fixture's legal issue event into the prior month (test-only, no production data).
set local session_replication_role = replica;
update invoices set issue_date=tests.period_end()-9,due_date=tests.period_end()-1,
  issued_at=((tests.period_end()-9)::timestamp at time zone 'Africa/Windhoek') where id=tests.id('inv:close');
reset session_replication_role;
-- A current-month payment settles part of the historical invoice, but does NOT affect the month-end cut.
select tests.remember('pay:late',tests.scalar('fin',format('select payment_record(%L,%L,300,''bank_transfer'',null,''EFT-LATE'',%L)::text',tests.id('client:abc'),tests.id('acct:nad'),tests.id('inv:close'))));
select tests.check('finance staff without close approval cannot freeze a period',tests.try('fin',format('select finance_close_receivables(%L,%L)',tests.period_end(),'month close')),'ERR:42501');
set local tests.assurance='aal1';
select tests.check('finance approver without AAL2 cannot close a period',tests.try('ceo',format('select finance_close_receivables(%L,%L)',tests.period_end(),'month close')),'ERR:42501');
set local tests.assurance='aal2';
select tests.check('future month cannot be closed',tests.try('ceo',format('select finance_close_receivables(%L,%L)',(date_trunc('month',now() at time zone 'Africa/Windhoek')::date+interval '1 month - 1 day')::date,'future')),'ERR:23514');
select tests.remember('close:month',tests.scalar('ceo',format('select finance_close_receivables(%L,%L)::text',tests.period_end(),'month close')));
select tests.check('period cutoff uses Namibia local midnight',(select cutoff_exclusive=((period_end+1)::timestamp at time zone 'Africa/Windhoek') from finance_period_closes where id=tests.id('close:month'))::text,'true');
select tests.check('closed receivables excludes payment recorded after cutoff',tests.scalar('ceo',format('select total::text from report_receivables_aging(%L) where client_name=''ABC Company''',tests.period_end())),'1000.00');
select tests.check('current live aging still includes later payment',tests.scalar('ceo','select total::text from report_receivables_aging(current_date) where client_name=''ABC Company'''),'700.00');
select tests.check('other divisions see no closed snapshot for Web client',tests.scalar('tech_staff',format('select count(*)::text from report_receivables_aging(%L)',tests.period_end())),'0');
select tests.check('a closed period cannot be silently reclosed',tests.try('ceo',format('select finance_close_receivables(%L,%L)',tests.period_end(),'second close')),'ERR:23514');
select tests.check('snapshot rows cannot be edited directly by staff',tests.try('ceo','update finance_receivables_snapshots set balance=0'),'ERR:42501');
select tests.check('snapshot rows cannot be deleted even by owner',tests.try_owner('delete from finance_receivables_snapshots'),'ERR:42501');
select tests.check('snapshot remains valid in the audit hash chain',public.audit_chain_verify()->>'valid','true');
select tests.finish();
rollback;
