#!/usr/bin/env bash
# Isolated, local-only HTTP pilot. Never point ADA_TEST_PG_URL at live DB.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ADA_TEST_PG_URL:?Set isolated local PostgreSQL admin URL}"
case "$ADA_TEST_PG_URL" in postgresql://*@127.0.0.1:*/*|postgresql://*@localhost:*/*) ;; *) echo "Refusing non-loopback DB";exit 2;; esac
URL="${ADA_TEST_PG_URL%/*}/ada_http_$$"
DB="${URL##*/}"
psql "$ADA_TEST_PG_URL" -Xq -v ON_ERROR_STOP=1 -c "create database $DB"
PID=""
cleanup(){ if [ -n "$PID" ];then kill "$PID" 2>/dev/null||true;wait "$PID" 2>/dev/null||true;fi;psql "$ADA_TEST_PG_URL" -Xq -v ON_ERROR_STOP=1 -c "drop database if exists $DB" >/dev/null; }
trap cleanup EXIT
psql "$URL" -Xq -v ON_ERROR_STOP=1 -f supabase/tests/00_supabase_shim.sql >/dev/null
for f in supabase/migrations/*.sql;do psql "$URL" -Xq -v ON_ERROR_STOP=1 -f "$f" >/dev/null;done
psql "$URL" -Xq -v ON_ERROR_STOP=1 -f supabase/tests/01_helpers.sql >/dev/null
psql "$URL" -Xq -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
select tests.setup();
select tests.setup_hr();
update websites set capabilities=capabilities||array['content.read'],api_key_hash=tests.keyhash('synthetic-http-content-key-01') where id=(select id from tests.ids where key='site:main');
update websites set api_key_hash=tests.keyhash('synthetic-http-limited-key-01') where id=(select id from tests.ids where key='site:limited');
select tests.remember('http:article',tests.scalar('ceo',$q$insert into content_posts(kind,slug,title,excerpt,category,body,display_date,public_date_label,source_date_precision) values('news','historic-public-story','Historical published article','Approved public account','Newsroom: Namibia | Technology','[{"id":"1","type":"paragraph","text":"Public story"}]','2019-10-01T00:00:00+02:00','October 2019','month') returning id::text$q$));
select tests.remember('http:draft',tests.scalar('ceo',$q$insert into content_posts(kind,slug,title,excerpt,category,body) values('news','private-only-draft','Private meeting notes','Private draft','Newsroom: Namibia','[{"id":"1","type":"paragraph","text":"Never public"}]') returning id::text$q$));
select tests.scalar('ceo',format('select content_transition(%L,''published'')::text',tests.id('http:article')));
alter role ada_public_api login;
SQL
(cd api && npm run build >/dev/null)
ROUTE_URL="$(echo "$URL" | sed -E 's#postgresql://[^@]+@#postgresql://ada_public_api@#')"
export PUBLIC_API_DATABASE_URL="$ROUTE_URL"
export PORT=31999
# Bind only to loopback in the pilot, using the actual production request handler.
node --input-type=module -e "import http from 'node:http';import {handle} from './api/dist/app.js';http.createServer(handle).listen(Number(process.env.PORT),'127.0.0.1')" >/tmp/ada-http-pilot-$$.log 2>&1 &
PID=$!
for n in $(seq 1 25);do if curl -fsS --noproxy '*' "http://127.0.0.1:$PORT/health" >/dev/null;then break;fi;sleep .2;done
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
const base='http://127.0.0.1:'+process.env.PORT;
const get=(path,key='synthetic-http-content-key-01')=>fetch(base+path,{headers:{'X-API-Key':key}});
let r=await get('/api/public/posts?kind=news&category=%40newsroom%3ATechnology&year=2019&limit=8');assert.equal(r.status,200);
const page=await r.json();assert.equal(page.total,1);assert.equal(page.items[0].slug,'historic-public-story');assert.equal(page.items[0].date_label,'October 2019');assert.equal(page.items[0].published_at,undefined);assert.equal(page.items[0].body,undefined);
r=await get('/api/public/posts/historic-public-story');assert.equal(r.status,200);assert.equal((await r.json()).body[0].text,'Public story');
assert.equal((await get('/api/public/posts/private-only-draft')).status,404);
assert.equal((await get('/api/public/posts','synthetic-http-limited-key-01')).status,403);
assert.equal((await get('/api/public/posts?limit=100000')).status,422);
assert.equal((await get('/api/public/posts','bad-key')).status,403);
console.log('PASS: actual HTTP archive, category/year filters, month precision, detail, draft denial, capability and parameter rejection');
JS
