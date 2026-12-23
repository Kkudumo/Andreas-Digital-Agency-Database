/**
 * @author Mr. Ghost
 * @signature 0x47484F5354
 * First-party ADA source, AI-assisted implementation.
 */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAccess, canAnywhere } from '@/lib/access';
import { createClient } from '@/lib/supabase/server';
import { Badge, Empty, PageHead } from '@/components/ui';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIZE = 50;
type Row = { title: string; href: string; kind: string; id?: string; status?: string };
type Crumb = { name: string; href: string };
type RecordKind = 'staff' | 'clients' | 'projects';
const CATEGORIES = {
  staff: { label: 'Staff', title: 'full_name', division: 'primary_division_id', status: 'employment_status', permission: 'staff.view' },
  clients: { label: 'Clients', title: 'name', division: 'owner_division_id', status: 'status', permission: 'clients.view' },
  projects: { label: 'Projects', title: 'name', division: 'lead_division_id', status: 'status', permission: 'projects.view' },
} as const;
const base = '/explorer';
const href = (...parts: string[]) => base + (parts.length ? '/' + parts.map(encodeURIComponent).join('/') : '');
const literal = (s: string) => '%' + s.replace(/[\\%_]/g, c => '\\' + c) + '%';
const isKind = (s: string): s is RecordKind => Object.hasOwn(CATEGORIES, s);
const uuid = (s: string) => { if (!UUID.test(s)) notFound(); return s; };

export default async function Explorer({ params, searchParams }: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const access = await requireAccess();
  const db = await createClient();
  const path = (await params).path ?? [];
  const sp = await searchParams;
  const q = (typeof sp.q === 'string' ? sp.q : '').trim().slice(0, 120);
  const page = Math.max(1, Math.min(1000, Number.parseInt(sp.page ?? '1', 10) || 1));
  const offset = (page - 1) * SIZE;
  const crumbs: Crumb[] = [{ name: 'Records', href: base }];
  let rows: Row[] = [], hasMore = false, failed = false;
  let openRecord: string | undefined;
  const add = (name: string, n: number) => crumbs.push({ name, href: href(...path.slice(0,n)) });
  const folder = (title: string, ...parts: string[]): Row => ({ title, href: href(...parts), kind: 'Folder' });
  const show = (data: any[] | null, count: number | null, error: unknown, map: (r: any) => Row) => {
    if (error) { failed = true; return; }
    rows = (data ?? []).map(map);
    hasMore = count !== null ? count > offset + SIZE : rows.length === SIZE;
  };
  const allowed = (kind: RecordKind) => kind === 'staff' || canAnywhere(access, CATEGORIES[kind].permission);
  const listTypes = async (parent: string[]) => {
    const result = await db.from('document_types').select('id,name').eq('is_active', true).order('sort_order');
    if (result.error) { failed = true; return; }
    rows = (result.data ?? []).map(t => folder(t.name,...parent,t.id));
    rows.push(folder('Other documents',...parent,'other'));
  };
  const listDocuments = async (type: string, division?: string, institutional?: string) => {
    const typeId = type === 'other' ? null : uuid(type);
    if (typeId) {
      const t = await db.from('document_types').select('name').eq('id',typeId).maybeSingle();
      if (!t.data) notFound();
      add(t.data.name,path.length);
    } else add('Other documents',path.length);
    if (institutional) {
      let query = db.from('documents')
        .select('id,title,status,effective_classification,document_links!document_links_document_id_fkey!inner(entity_institutional_id,removed_at)',{count:'exact'})
        .eq('document_links.entity_institutional_id',institutional).is('document_links.removed_at',null).neq('status','disposed');
      query = typeId ? query.eq('document_type_id',typeId) : query.is('document_type_id',null);
      if (q) query = query.ilike('title',literal(q));
      const r = await query.order('title').order('id').range(offset,offset+SIZE-1);
      show(r.data,r.count,r.error,d=>({title:d.title,href:'/documents/'+d.id,kind:d.effective_classification === 'internal' ? 'Document' : d.effective_classification,status:d.status}));
    } else {
      let query=db.from('documents').select('id,title,status,effective_classification',{count:'exact'}).neq('status','disposed');
      query=division?query.eq('division_id',division):query.is('division_id',null);
      query=typeId?query.eq('document_type_id',typeId):query.is('document_type_id',null);
      if(q)query=query.ilike('title',literal(q));
      const r=await query.order('title').order('id').range(offset,offset+SIZE-1);
      show(r.data,r.count,r.error,d=>({title:d.title,href:'/documents/'+d.id,kind:d.effective_classification === 'internal' ? 'Document' : d.effective_classification,status:d.status}));
    }
  };
  const linkedInstitutional = async (kind: RecordKind, id: string) => {
    const r=await db.from('entity_registry').select('institutional_id').eq('table_name',kind).eq('entity_id',id).maybeSingle();
    if (!r.data) notFound();
    return r.data.institutional_id as string;
  };
  const projectFromParent = (kind: 'staff'|'clients', id: string) => kind==='staff'
    ? db.from('projects').select('id,name,ada_id,status,project_members!inner(staff_id)',{count:'exact'}).eq('project_members.staff_id',id).is('deleted_at',null)
    : db.from('projects').select('id,name,ada_id,status',{count:'exact'}).eq('client_id',id).is('deleted_at',null);

  if (!path.length) {
    const {data,error}=await db.from('divisions').select('id,name').eq('is_active',true).order('sort_order');
    if(error) failed=true;
    else rows=(data??[]).map(d=>folder(d.name,d.id));
    rows.push(folder('Central / unassigned','central'));
  } else {
    const div=path[0]==='central'?undefined:uuid(path[0]);
    if(div){const r=await db.from('divisions').select('name').eq('id',div).eq('is_active',true).maybeSingle();if(!r.data)notFound();add(r.data.name,1);}
    else add('Central / unassigned',1);
    if(path.length===1){
      rows=(Object.keys(CATEGORIES) as RecordKind[]).filter(allowed).map(kind=>folder(CATEGORIES[kind].label,path[0],kind));
      if(canAnywhere(access,'documents.view'))rows.push(folder('Documents',path[0],'documents'));
    } else if(path[1]==='documents'){
      if(!canAnywhere(access,'documents.view'))notFound();
      add('Documents',2);
      if(path.length===2)await listTypes(path);
      else if(path.length===3)await listDocuments(path[2],div);
      else notFound();
    } else {
      const kind=path[1];if(!isKind(kind)||!allowed(kind))notFound();
      const cfg=CATEGORIES[kind];add(cfg.label,2);
      let query=db.from(kind).select('id,ada_id,'+cfg.title+','+cfg.status,{count:'exact'}).is('deleted_at',null);
      query=div?query.eq(cfg.division,div):query.is(cfg.division,null);
      if(path.length===2){
        if(q)query=query.ilike(cfg.title,literal(q));
        const r=await query.order(cfg.title).order('id').range(offset,offset+SIZE-1);
        show(r.data,r.count,r.error,(rec:any)=>({title:rec[cfg.title],href:href(...path,rec.id),kind:'Record',id:rec.ada_id,status:rec[cfg.status]}));
      } else {
        const id=uuid(path[2]);
        const r=await query.eq('id',id).maybeSingle();if(!r.data)notFound();
        const rec=r.data as any;add(rec[cfg.title],3);openRecord='/'+kind+'/'+id;
        if(path.length===3){
          if(kind!=='projects'&&canAnywhere(access,'projects.view'))rows.push(folder('Projects',...path,'projects'));
          if(canAnywhere(access,'documents.view'))rows.push(folder('Documents',...path,'documents'));
        } else if(path[3]==='documents'){
          if(!canAnywhere(access,'documents.view'))notFound();
          add('Documents',4);
          if(path.length===4)await listTypes(path);
          else if(path.length===5)await listDocuments(path[4],undefined,await linkedInstitutional(kind,id));
          else notFound();
        } else if(path[3]==='projects'&&kind!=='projects'&&canAnywhere(access,'projects.view')){
          add('Projects',4);
          let projects=projectFromParent(kind,id);
          if(path.length===4){
            if(q)projects=projects.ilike('name',literal(q));
            const p=await projects.order('name').order('id').range(offset,offset+SIZE-1);
            show(p.data,p.count,p.error,pr=>({title:pr.name,href:href(...path,pr.id),kind:'Project',id:pr.ada_id,status:pr.status}));
          } else {
            const pid=uuid(path[4]);
            const p=await projects.eq('id',pid).maybeSingle();if(!p.data)notFound();
            add((p.data as any).name,5);openRecord='/projects/'+pid;
            if(path.length===5){if(canAnywhere(access,'documents.view'))rows.push(folder('Documents',...path,'documents'));}
            else if(path[5]==='documents'&&canAnywhere(access,'documents.view')){
              add('Documents',6);
              if(path.length===6)await listTypes(path);
              else if(path.length===7)await listDocuments(path[6],undefined,await linkedInstitutional('projects',pid));
              else notFound();
            } else notFound();
          }
        } else notFound();
      }
    }
  }
  const pagination=(n:number)=>href(...path)+'?'+new URLSearchParams({q,page:String(n)}).toString();
  return <>
    <PageHead title={crumbs.at(-1)?.name ?? 'Records'} sub="Browse original records and connected documents, with permissions enforced by the database." eyebrow="ADA Hub / Record explorer"/>
    <section className="card stack">
      <nav aria-label="Folder path" className="row">{crumbs.map((c,i)=><span key={c.href}>{i>0&&<span aria-hidden="true"> / </span>}<Link href={c.href}>{c.name}</Link></span>)}</nav>
      <form role="search" action="/search" method="get" className="row"><label>Search all authorized records<input type="search" name="q" placeholder="Name, document title, reference"/></label><button className="primary">Search Hub</button></form>
      {path.length>1&&<form action={href(...path)} method="get" className="row"><label>Filter records in this folder<input type="search" name="q" defaultValue={q} placeholder="Find a title"/></label><button type="submit">Filter</button></form>}
      {openRecord&&<Link className="primary" href={openRecord}>Open original record</Link>}
      {failed?<p role="alert">This folder could not be loaded. Please try again.</p>:rows.length===0?<Empty>No records visible in this folder.</Empty>:<div className="grid g2">{rows.filter(r=>!q||r.kind!=='Folder'||r.title.toLocaleLowerCase().includes(q.toLocaleLowerCase())).map(r=><Link key={r.href} className="office-document-card" href={r.href}><span className="document-card-kind">{r.kind}</span><strong>{r.title}</strong><span className="document-card-meta">{r.id??''} {r.status&&<Badge v={r.status}/>}</span></Link>)}</div>}
      <div className="row">{page>1&&<Link href={pagination(page-1)}>← Previous</Link>}{hasMore&&<Link href={pagination(page+1)}>Next →</Link>}</div>
    </section>
  </>;
}
