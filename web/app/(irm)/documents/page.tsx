import Link from 'next/link';
import { requireAccess, canAnywhere } from '@/lib/access';
import { createClient } from '@/lib/supabase/server';
import { Badge, Empty, Flash, PageHead } from '@/components/ui';

const PAGE_SIZE=60;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Params={ok?:string;error?:string;q?:string;division?:string;type?:string;page?:string};
export default async function DocumentsPage({searchParams}:{searchParams:Promise<Params>}) {
  const access=await requireAccess(); const sp=await searchParams;
  const supabase=await createClient();
  const q=(typeof sp.q==='string'?sp.q:'').trim().slice(0,150);
  const division=typeof sp.division==='string'&&UUID.test(sp.division)?sp.division:'';
  const type=typeof sp.type==='string'&&UUID.test(sp.type)?sp.type:'';
  const page=Math.max(1,Math.min(1000,Number.parseInt(sp.page??'1',10)||1));
  const [divisionList,typeList,projectList]=await Promise.all([
    supabase.from('divisions').select('id,name').order('name'),
    supabase.from('document_types').select('id,name').eq('is_active',true).order('sort_order'),
    supabase.from('projects').select('id,name,ada_id').is('deleted_at',null).order('name').limit(100)
  ]);
  let query=supabase.from('documents').select('id,title,status,effective_classification,updated_at,document_type_id,division_id,document_type:document_types(name),division:divisions!division_id(name)',{count:'exact'}).neq('status','disposed');
  if (q) query=query.ilike('title','%'+q.replace(/[\\%_]/g,(c)=>'\\'+c)+'%');
  if (division) query=query.eq('division_id',division);
  if (type) query=query.eq('document_type_id',type);
  const {data,error,count}=await query.order('updated_at',{ascending:false}).order('id').range((page-1)*PAGE_SIZE,page*PAGE_SIZE-1);
  const rows=(data??[]) as any[];
  const ids=rows.map(r=>r.id);
  const reg=ids.length?((await supabase.from('entity_registry').select('entity_id,institutional_id').eq('table_name','documents').in('entity_id',ids)).data??[]):[];
  const inst=new Map(reg.map((r:any)=>[r.entity_id,r.institutional_id]));
  const folders=new Map<string, {name:string; files:any[]}>();
  for(const d of rows) {
    const key=(d.division_id??'central')+'/'+(d.document_type_id??'other');
    if(!folders.has(key)) folders.set(key,{name:`${d.division?.name??'General'} / ${d.document_type?.name??'Other documents'}`,files:[]});
    folders.get(key)!.files.push(d);
  }
  const sorted=[...folders.entries()].sort(([,a],[,b])=>a.name.localeCompare(b.name));
  const canCreate=canAnywhere(access,'documents.create');
  function href(target:number) {
    const p=new URLSearchParams();if(q)p.set('q',q);if(division)p.set('division',division);if(type)p.set('type',type);p.set('page',String(target));return '/documents?'+p.toString();
  }
  return <>
    <PageHead title="Document library" sub="One original, versioned record. Browse by division, document type or project; opening a file uses the secure viewer." action={canCreate?{href:'/documents/new',label:'New document'}:null}/>
    <Flash error={sp.error??(error?'The document library could not be loaded.':undefined)} ok={sp.ok}/>
    <section className="card stack">
      <h2>File explorer</h2>
      <form method="get" action="/documents" className="stack">
        <div className="row"><label>Find document<input type="search" name="q" defaultValue={q} placeholder="Search titles"/></label>
        <label>Division<select name="division" defaultValue={division}><option value="">All visible divisions</option>{(divisionList.data??[]).map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label>Document folder<select name="type" defaultValue={type}><option value="">All types</option>{(typeList.data??[]).map((t:any)=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label></div>
        <div className="row"><button type="submit" className="primary">Find files</button><Link href="/documents">Clear filters</Link></div>
      </form>
      <p className="muted small">Folder groups are derived from authorized original records, not duplicate copies. Protected documents still require their own content permission.</p>
    </section>
    <section className="card stack">
      <h2>Project folders</h2>
      {(projectList.data??[]).length===0?<Empty>No projects visible.</Empty>:<div className="grid g2">{(projectList.data??[]).map((p:any)=><Link key={p.id} className="office-document-card" href={`/projects/${p.id}#project-documents`}><span className="document-card-kind">PROJECT FOLDER</span><strong>{p.name}</strong><span className="document-card-meta">{p.ada_id} · Open original project files</span></Link>)}</div>}
      <p className="muted small">Showing up to 100 visible projects. Use <Link href="/projects">Projects</Link> for the full directory.</p>
    </section>
    <section className="card stack">
      <h2>Files by division and type</h2>
      <p className="muted small">{count===null?'':`${count} matching visible records · page ${page}`}</p>
      {!rows.length?<Empty>No matching documents. {canCreate&&<>Create one with <Link href="/documents/new">New document</Link>.</>}</Empty>:sorted.map(([key,folder])=><details key={key} open>
        <summary><strong>{folder.name}</strong> <span className="muted small">{folder.files.length} on this page</span></summary>
        <div className="scroll"><table><thead><tr><th>ID</th><th>Document</th><th>Status</th><th>Updated</th></tr></thead><tbody>{folder.files.map(d=><tr key={d.id}>
          <td className="mono">{inst.get(d.id)??'—'}</td><td><Link href={`/documents/${d.id}`}><b>{d.title}</b></Link>{d.effective_classification!=='internal'&&<> <Badge v={d.effective_classification}/></>}</td><td><Badge v={d.status}/></td><td>{new Date(d.updated_at).toLocaleDateString('en-GB')}</td>
        </tr>)}</tbody></table></div>
      </details>)}
      <div className="row">{page>1&&<Link href={href(page-1)}>← Previous page</Link>}{count!==null&&page*PAGE_SIZE<count&&<Link href={href(page+1)}>Next page →</Link>}</div>
    </section>
  </>;
}
