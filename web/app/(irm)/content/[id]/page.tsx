import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAccess,can } from '@/lib/access';
import { createClient } from '@/lib/supabase/server';
import { Badge, Flash, PageHead } from '@/components/ui';
import { fmtDate } from '@/lib/format';
import { PostFields } from '../fields';
import { savePostAction,postStepAction,linkContentSourceAction } from '../actions';
export default async function PostPage({params,searchParams}:{params:Promise<{id:string}>,searchParams:Promise<{ok?:string,error?:string}>}) {
  const {id}=await params,sp=await searchParams,access=await requireAccess();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))notFound();
  const supabase=await createClient();const {data:p}=await supabase.from('content_posts').select('id,title,kind,slug,excerpt,category,body,cover_path,external_url,public_author,cover_alt,featured,division_id,status,published_at,approved_at,author_staff_id').eq('id',id).maybeSingle();if(!p)notFound();
  const editor=can(access,'content.update',p.division_id)||p.author_staff_id===access.staff.id,publisher=can(access,'content.publish'),archive=can(access,'content.archive',p.division_id)||publisher;
  const edit=editor&&['draft','unpublished'].includes(p.status);
  const {data:reg}=await supabase.from('entity_registry').select('institutional_id').eq('table_name','content_posts').eq('entity_id',id).maybeSingle();
  const {data:links}=reg?await supabase.from('document_links').select('document_id,source_version_id,documents(title)').eq('entity_institutional_id',reg.institutional_id).not('source_version_id','is',null).is('removed_at',null):{data:[]};
  const sources=await Promise.all((links??[]).map(async(l:any)=>{const [{data:source},{data:latest}]=await Promise.all([supabase.from('document_versions').select('version_no').eq('id',l.source_version_id).maybeSingle(),supabase.from('document_versions').select('version_no').eq('document_id',l.document_id).order('version_no',{ascending:false}).limit(1).maybeSingle()]);return {...l,source:source?.version_no,latest:latest?.version_no}}));
  const {data:docs}=edit?await supabase.from('documents').select('id,title,document_type:document_types(name)').eq('status','active').order('title').limit(100):{data:[]};
  const transitions:{to:string,text:string}[]=[];
  if(edit)transitions.push({to:'pending_approval',text:'Submit for approval'});
  if(publisher&&p.status==='pending_approval')transitions.push({to:'approved',text:'Approve public content'});
  if(publisher&&p.status==='approved')transitions.push({to:'published',text:'Publish approved article'});
  if(publisher&&p.status==='published')transitions.push({to:'unpublished',text:'Withdraw from website'});
  if((editor||publisher)&&p.status==='pending_approval')transitions.push({to:'draft',text:'Return to draft'});
  if(archive&&p.status!=='archived')transitions.push({to:'archived',text:'Archive permanently'});
  return <><PageHead title={p.title} sub="Authoritative public content record"/><Flash ok={sp.ok} error={sp.error}/><p><Badge v={p.status}/> Published: {fmtDate(p.published_at)} · approval: {fmtDate(p.approved_at)}</p>
  <section className="card stack"><h2>{edit?'Edit draft':'Approved / historical version'}</h2>{edit?<form className="stack" action={savePostAction}><input type="hidden" name="id" value={id}/><PostFields post={p}/><button className="primary">Save draft</button></form>:<><p>{p.excerpt}</p>{Array.isArray(p.body)&&p.body.map((x:any,i:number)=>typeof x?.text==='string'?<p key={i}>{x.text}</p>:null)}<p className="muted">Published articles are not edited here until deliberately withdrawn. Historic article addresses are preserved.</p></>}</section>
  {!!transitions.length&&<section className="card stack"><h2>Publication controls</h2><p className="muted">Only approved public text is eligible. Do not include confidential meeting minutes.</p>{transitions.map(t=><form action={postStepAction} className="row" key={t.to}><input type="hidden" name="id" value={id}/><input type="hidden" name="to" value={t.to}/>{['unpublished','archived','draft'].includes(t.to)&&<label>Reason<input name="reason" maxLength={400}/></label>}<button className={t.to==='published'?'primary':''}>{t.text}</button></form>)}</section>}
  <section className="card stack"><h2>Internal source evidence</h2><p className="muted">A saved source version informs this summary only. If the source changes, review the public text separately. Original document access remains restricted.</p>
  {sources.map((s:any)=><p key={s.source_version_id}><Link href={'/documents/'+s.document_id}>{s.documents?.title??'Source document'}</Link> · Version {s.source??'not visible'} {s.source&&s.latest&&s.latest>s.source?<b> — newer version {s.latest}, review needed</b>:null}</p>)}
  {edit&&<form action={linkContentSourceAction} className="row"><input type="hidden" name="id" value={id}/><label>Visible source document<select name="doc" required defaultValue=""><option value="" disabled>Choose source</option>{(docs??[]).map((d:any)=><option value={d.id} key={d.id}>{d.title}</option>)}</select></label><label>Exact version<input type="number" min="1" name="version" required/></label><button>Link source for review</button></form>}</section>
  <Link href="/content">Back to publishing archive</Link></>;
}
