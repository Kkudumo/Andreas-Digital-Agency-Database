// Produces a local-only fixture transaction from exact existing public article metadata.
// The shell pilot applies it ONLY to its disposable PostgreSQL database.
import fs from 'node:fs';import assert from 'node:assert/strict';
const src=JSON.parse(fs.readFileSync(new URL('../web/data/legacy-public-editorial.json',import.meta.url),'utf8'));
assert.equal(src.record_count,20);
assert.equal(src.items.filter(x=>x.source_date_precision==='month').length,15);
assert.equal(new Set(src.items.map(x=>x.slug)).size,20);
const rows=src.items.map(({kind,slug,title,excerpt,category,body,cover_path,cover_alt,public_author,featured,display_date,public_date_label,source_date_precision})=>({kind,slug,title,excerpt,category,body,cover_path,cover_alt,public_author,featured,display_date,public_date_label,source_date_precision}));
const literal='$ada_legacy_public_fixture$'+JSON.stringify(rows)+'$ada_legacy_public_fixture$';assert.ok(!JSON.stringify(rows).includes('$ada_legacy_public_fixture$'));
console.log(`begin;
select tests.setup();select tests.setup_hr();
select set_config('request.jwt.claim.sub',tests.uid('ceo')::text,true),set_config('request.jwt.claims',jsonb_build_object('sub',tests.uid('ceo'),'aal','aal2')::text,true);
set local role authenticated;
insert into content_posts(kind,slug,title,excerpt,category,body,cover_path,cover_alt,public_author,featured,display_date,public_date_label,source_date_precision)
select kind,slug,title,excerpt,category,body,cover_path,cover_alt,public_author,featured,display_date,public_date_label,source_date_precision
from jsonb_to_recordset(${literal}::jsonb) as x(kind text,slug text,title text,excerpt text,category text,body jsonb,cover_path text,cover_alt text,public_author text,featured boolean,display_date timestamptz,public_date_label text,source_date_precision text);
reset role;
update websites set capabilities=capabilities||array['content.read'] where id=(select id from tests.ids where key='site:main') and not ('content.read'=any(capabilities));
select tests.check('all 20 original public stories enter as drafts',(select count(*)::text from content_posts where status='draft'),'20');
select tests.check('new historic drafts are not returned by public API',(tests.pub('main','posts_page')::jsonb->>'total'),'0');
select set_config('request.jwt.claim.sub',tests.uid('ceo')::text,true),set_config('request.jwt.claims',jsonb_build_object('sub',tests.uid('ceo'),'aal','aal2')::text,true);
set local role authenticated;
select content_transition(id,'published') from content_posts where status='draft';
reset role;
select tests.check('all original public stories are available after explicit approval/publication',(tests.pub('main','posts_page')::jsonb->>'total'),'20');
select tests.check('old addresses stay retrievable',(tests.pub('main','post',quote_literal('building-ada-at-24'))::jsonb->>'title'),(select title from content_posts where slug='building-ada-at-24'));
select tests.check('month-only historical dates are not fabricated in detail',(select concat_ws('|',j->>'date_label',(j?'published_at')::text) from (select tests.pub('main','post',quote_literal('building-ada-at-24'))::jsonb j)x),'August 2026|false');
select tests.finish();rollback;`);
