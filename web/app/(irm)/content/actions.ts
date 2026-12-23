'use server';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { requireAccess } from '@/lib/access';
import { call } from '@/lib/db';
import { back, friendly } from '@/lib/flash';
import { str } from '@/lib/format';

const KINDS=['news','announcement','update','journal'];
const STATES=['draft','pending_approval','approved','published','unpublished','archived'];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fields(fd:FormData) {
  const kind=str(fd.get('kind'))??'news';
  const title=str(fd.get('title'))??'';
  const slug=(str(fd.get('slug'))??title).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,120);
  const body=(str(fd.get('body'))??'').split(/\r?\n\s*\r?\n/).map(x=>x.trim()).filter(Boolean).map((text,i)=>({id:'p'+(i+1),type:'paragraph',text}));
  return {kind:KINDS.includes(kind)?kind:'news',title,slug,excerpt:str(fd.get('excerpt')),category:str(fd.get('category')),body,cover_path:str(fd.get('cover_path')),external_url:str(fd.get('external_url')),public_author:str(fd.get('public_author')),cover_alt:str(fd.get('cover_alt')),featured:fd.get('featured')==='on'};
}
export async function createPostAction(fd:FormData) {
  await requireAccess();
  const f=fields(fd);if(f.title.length<2||f.slug.length<3)back('/content','error','Enter a title and valid public address.');
  if(JSON.stringify(f.body).length>150000)back('/content','error','Article body is too long.');
  const supabase=await createClient();
  const {data,error}=await supabase.from('content_posts').insert({...f,division_id:str(fd.get('division_id'))}).select('id').single();
  if(error||!data)back('/content','error',friendly(error));
  revalidatePath('/content');back('/content/'+data.id,'ok','Draft created. Nothing has been made public.');
}
export async function savePostAction(fd:FormData) {
  await requireAccess();const id=str(fd.get('id'))??'';if(!UUID.test(id))back('/content','error','Post not found.');
  const f=fields(fd);if(f.title.length<2||f.slug.length<3||JSON.stringify(f.body).length>150000)back('/content/'+id,'error','Title, address or body is invalid.');
  const supabase=await createClient();
  // Edit drafts only in this UI. Published content must be deliberately withdrawn
  // before changes are saved; never silently bypass the existing approval workflow.
  const {data,error}=await supabase.from('content_posts').update(f).eq('id',id).in('status',['draft','unpublished']).select('id').maybeSingle();
  if(error||!data)back('/content/'+id,'error','Save refused: '+(error?friendly(error):'return the post to draft or unpublish before editing.'));
  revalidatePath('/content');back('/content/'+id,'ok','Saved. Submit this revision for approval before publishing.');
}
export async function postStepAction(fd:FormData) {
  await requireAccess();const id=str(fd.get('id'))??'',to=str(fd.get('to'))??'';if(!UUID.test(id)||!STATES.includes(to))back('/content','error','Invalid publication action.');
  // Author identity, scoped permissions and publication state are enforced by DB.
  const {error}=await call('content_transition',{p_id:id,p_to:to,p_reason:str(fd.get('reason'))});
  if(error)back('/content/'+id,'error',friendly(error));
  revalidatePath('/content');back('/content/'+id,'ok','Publication state changed to '+to.replaceAll('_',' ')+'. Website connection must be verified before release.');
}

export async function linkContentSourceAction(fd:FormData) {
  await requireAccess();const id=str(fd.get('id'))??'',doc=str(fd.get('doc'))??'',version=Number(fd.get('version'));
  if(!UUID.test(id)||!UUID.test(doc)||!Number.isInteger(version)||version<1)back('/content/'+id,'error','Choose an existing source and version.');
  const {error}=await call('content_link_source',{p_post:id,p_doc:doc,p_version:version});
  if(error)back('/content/'+id,'error',friendly(error));
  revalidatePath('/content/'+id);back('/content/'+id,'ok','Source version linked internally; no document content was published.');
}

/** The original public website's exact 20 records. This imports drafts only;
 * a later explicit approval and verified cutover controls the public release.
 * Never overwrite an existing version or turn a private document into a post. */
export async function importLegacyHistoryAction(){
  const access=await requireAccess();
  const supabase=await createClient();
  const {data:assurance}=await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if(!access.permissions.some(g=>g.key==='content.publish'&&g.division_id===null)||assurance?.currentLevel!=='aal2')back('/content','error','Agency-wide publishing access and MFA are required to import historic public content.');
  const manifest=(await import('@/data/legacy-public-editorial.json')).default;
  const {data:found,error:checkError}=await supabase.from('content_posts').select('slug,status').in('slug',manifest.items.map(i=>i.slug));
  if(checkError)back('/content','error',friendly(checkError));
  const existing=new Set((found??[]).map(p=>p.slug));
  const rows=manifest.items.filter(i=>!existing.has(i.slug)).map(i=>({kind:i.kind,slug:i.slug,title:i.title,excerpt:i.excerpt,category:i.category,body:i.body,cover_path:i.cover_path,cover_alt:i.cover_alt,public_author:i.public_author,featured:i.featured,display_date:i.display_date,public_date_label:i.public_date_label,source_date_precision:i.source_date_precision}));
  if(!rows.length)back('/content','ok','All legacy addresses already exist; nothing was overwritten.');
  const {error}=await supabase.from('content_posts').insert(rows);
  if(error)back('/content','error',friendly(error));
  revalidatePath('/content');back('/content','ok',rows.length+' original public stories imported as drafts. Existing records untouched. Review and approve before Hub cutover.');
}
