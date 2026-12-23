#!/usr/bin/env bash
# Isolated browser pilot using ONLY disposable local fixtures. No production credentials, no network-facing server.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${PILOT_RUNTIME:?Set PILOT_RUNTIME to a dedicated writable runtime directory}"
: "${PILOT_PG_SHARE:?Set PILOT_PG_SHARE to PostgreSQL share directory}"
: "${POSTGREST:?Set POSTGREST binary path}"
: "${PILOT_PLAYWRIGHT:?Set Playwright module file path}"
R="$PILOT_RUNTIME"; mkdir -p "$R/store" "$R/logs"; export PILOT_STORE_DIR="$R/store"
mkdir -p "$R/cache" "$R/home"; export XDG_CACHE_HOME="$R/cache" HOME="$R/home"
D="$R/pgdata"; DB=postgresql://postgres@127.0.0.1:5432/ada_live
# Refuse to reuse a cluster or interfere with any existing listener.
[ ! -e "$D" ] || { echo "A fresh pilot runtime is required"; exit 1; }
initdb -D "$D" -L "$PILOT_PG_SHARE" -U postgres -A trust --no-locale --encoding=UTF8 > "$R/logs/init.log"
pg_ctl -D "$D" -l "$R/logs/postgres.log" -o "-p 5432 -k '' -h 127.0.0.1" start
PG= GW= NX=
cleanup(){ [[ -z "$NX" ]] || kill "$NX" 2>/dev/null || true; [[ -z "$GW" ]] || kill "$GW" 2>/dev/null || true; [[ -z "$PG" ]] || kill "$PG" 2>/dev/null || true; pg_ctl -D "$D" -m fast stop >/dev/null 2>&1 || true; }
trap cleanup EXIT
psql -X -q -v ON_ERROR_STOP=1 postgresql://postgres@127.0.0.1:5432/postgres -c 'create database ada_live'
psql_(){ psql -X -q -v ON_ERROR_STOP=1 "$DB" "$@"; }
psql_ -f supabase/tests/00_supabase_shim.sql >/dev/null
for f in supabase/migrations/*.sql; do psql_ -f "$f" >/dev/null; done
psql_ -f supabase/tests/01_helpers.sql >/dev/null
psql_ -c "create role authenticator login password 'x' noinherit; grant anon, authenticated to authenticator;"
psql_ >/dev/null <<'SQL'
select tests.setup();select tests.setup_hr();update auth.users set email_confirmed_at=null where email='outsider@ada.test';select tests.bank_account('nad');select tests.finance_world();select tests.issued_invoice('pilot-close','client:abc',1000);
set session_replication_role=replica;
update invoices set issue_date=(date_trunc('month',now() at time zone 'Africa/Windhoek')::date-10),due_date=(date_trunc('month',now() at time zone 'Africa/Windhoek')::date-2),issued_at=((date_trunc('month',now() at time zone 'Africa/Windhoek')::date-10)::timestamp at time zone 'Africa/Windhoek') where id=tests.id('inv:pilot-close');
reset session_replication_role;
select tests.remember('pilot:close',tests.scalar('ceo',format('select finance_close_receivables(%L,%L)::text',date_trunc('month',now() at time zone 'Africa/Windhoek')::date-1,'synthetic pilot close')));
select tests.mk_doc('ceo','pilotpdf','Synthetic project PDF','report','web','project:P_web');
select tests.mk_doc('ceo','filing','Synthetic unfiled report','report','web');
SQL
DOC="$(psql_ -Atc "select tests.id('doc:pilotpdf')")"
K="$DOC/00000000-0000-4000-8000-0000000000cc.pdf"
python - "$R/store" "$K" <<'PY'
import sys,hashlib
from pathlib import Path
store,key=sys.argv[1:]
stream=b'BT /F1 18 Tf 30 100 Td (ADA synthetic document) Tj ET'
objs=[b'<</Type /Catalog /Pages 2 0 R>>',b'<</Type /Pages /Kids [3 0 R] /Count 1>>',b'<</Type /Page /Parent 2 0 R /MediaBox [0 0 320 200] /Resources <</Font <</F1 4 0 R>>>> /Contents 5 0 R>>',b'<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',b'<</Length '+str(len(stream)).encode()+b'>>\nstream\n'+stream+b'\nendstream']
data=b'%PDF-1.4\n';offsets=[0]
for i,x in enumerate(objs,1):
 offsets.append(len(data));data+=str(i).encode()+b' 0 obj\n'+x+b'\nendobj\n'
xref=len(data);data+=b'xref\n0 6\n0000000000 65535 f \n'+b''.join(f'{o:010d} 00000 n \n'.encode() for o in offsets[1:])+b'trailer\n<</Size 6 /Root 1 0 R>>\nstartxref\n'+str(xref).encode()+b'\n%%EOF\n'
Path(store,key.encode().hex()).write_bytes(data)
PY
FILE="$R/store/$(printf '%s' "$K"|od -An -tx1 |tr -d ' \n')"
HASH="$(sha256sum "$FILE"|cut -d' ' -f1)"; SIZE="$(wc -c < "$FILE")"
psql_ -v path="$K" -v hash="$HASH" -v size="$SIZE" >/dev/null <<'SQL'
select tests.try('ceo',format('insert into storage.objects(bucket_id,name) values (''documents'',%L)',:'path'));
select tests.scalar('ceo',format('select document_add_version(%L,''supabase'',%L,%L,%s,''application/pdf'',''synthetic.pdf'')::text',tests.id('doc:pilotpdf'),:'path',:'hash',:'size'));
SQL
export PILOT_ORIGINAL_FILE="$FILE"
export PILOT_FILING_ID="$(psql_ -Atc "select tests.id('doc:filing')")"
export PILOT_PROJECT_ID="$(psql_ -Atc "select tests.id('project:P_web')")"
export PILOT_MONTH_END="$(psql_ -Atc "select date_trunc('month',now() at time zone 'Africa/Windhoek')::date-1")"
export PILOT_SCREENSHOT="$R/project-document-preview.png"
# PostgREST 12, the existing gateway and Next serve only this synthetic pilot.
PGRST_SERVER_HOST=127.0.0.1 "$POSTGREST" scripts/pilot-live/pgrst.conf > "$R/logs/pgrst.log" 2>&1 & PG=$!
GW_DEBUG=1 node scripts/pilot-live/gateway.mjs > "$R/logs/gateway.log" 2>&1 & GW=$!
(cd web && exec env NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=placeholder-for-build-only NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3100) > "$R/logs/next.log" 2>&1 & NX=$!
ready=0; for i in $(seq 1 45); do if curl -fsS -o /dev/null http://127.0.0.1:3100/login; then ready=1; break; fi; sleep 1; done
[ "$ready" = 1 ] || { echo "Pilot application not ready"; exit 1; }
node scripts/pilot-live/enterprise-governance-journey.mjs
