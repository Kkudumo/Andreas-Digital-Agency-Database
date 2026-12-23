-- Protected registration, exact reference, MFA and integrity checks at the database/storage boundary.
begin;
select tests.setup();
select tests.setup_hr();
select tests.mk_doc('ceo','locked','Protected board record','legal','web',null,'restricted');
select tests.mk_doc('web_lead','normal','Ordinary proposal','proposal','web');
insert into tests.ids values ('x:random', gen_random_uuid());
create function tests.store_version(p_user text,p_key text,p_suffix text,p_hash text) returns text language plpgsql as $$
declare d uuid := tests.id('doc:'||p_key); k text; ret text;
begin
  k := d || '/' || p_suffix || '.pdf';
  ret:=tests.try(p_user,format($q$ insert into storage.objects(bucket_id,name) values ('documents',%L) $q$,k));
  if ret<>'ok' then raise exception 'fixture upload: %',ret; end if;
  ret:=tests.scalar(p_user,format($q$ select document_add_version(%L,'supabase',%L,%L,100,'application/pdf')->>'version_id' $q$,d,k,p_hash));
  return ret;
end $$;
select tests.remember('ver:locked',tests.store_version('ceo','locked','00000000-0000-4000-8000-0000000000a1',repeat('a',64)));
select tests.remember('ver:normal',tests.store_version('web_lead','normal','00000000-0000-4000-8000-0000000000b1',repeat('b',64)));
create function tests.files(p_user text,p_key text) returns text language sql as $$
 select tests.scalar(p_user,format($q$ select count(*)::text from storage.objects where name like %L $q$,tests.id('doc:'||p_key)||'/%'))
$$;
select tests.check('AAL2 authorized protected file is readable',tests.files('ceo','locked'),'1');
select tests.check('AAL2 still refuses unauthorized division protected file',tests.files('web_lead','locked'),'0');
set local tests.assurance='aal1';
select tests.check('AAL1 can see eligible title metadata but not protected content',tests.scalar('ceo',format($q$ select count(*)::text from documents where id=%L $q$,tests.id('doc:locked')))||'|'||tests.files('ceo','locked'),'1|0');
select tests.check('AAL1 direct RPC cannot open protected file',tests.scalar('ceo',format($q$ select coalesce(document_open(%L)::text,'null') $q$,tests.id('doc:locked'))),'null');
select tests.check('AAL1 does not defeat ordinary division permission checks',tests.files('web_lead','normal')||'|'||tests.files('tech_staff','normal'),'1|0');
set local tests.assurance='aal2';
select tests.check('AAL2 restores protected read for entitled staff',tests.files('ceo','locked'),'1');
-- use a properly formatted nonmatching digest, not an invalid string.
select tests.scalar('ceo',format($q$ select document_record_integrity_check(%L,repeat('f',64)) $q$,tests.id('ver:locked')));
select tests.check('integrity failed version cannot be fetched directly',tests.files('ceo','locked'),'0');
select tests.scalar('ceo',format($q$ select document_record_integrity_check(%L,repeat('a',64)) $q$,tests.id('ver:locked')));
select tests.check('successful integrity match permits valid protected file again',tests.files('ceo','locked'),'1');
select tests.scalar('web_lead',format($q$ select document_version_transition(%L,'withdrawn','obsolete') $q$,tests.id('ver:normal')));
select tests.check('withdrawn version cannot be fetched directly',tests.files('web_lead','normal'),'0');
select tests.check('unknown file and unauthorized protected path are equally hidden',tests.scalar('web_lead',format($q$ select document_storage_can(%L,'read')::text $q$,tests.id('doc:locked')||'/00000000-0000-4000-8000-0000000000a1.pdf'))||'|'||tests.scalar('web_lead',format($q$ select document_storage_can(%L,'read')::text $q$,tests.id('x:random')||'/00000000-0000-4000-8000-0000000000a1.pdf')),'false|false');
select tests.finish();
rollback;
