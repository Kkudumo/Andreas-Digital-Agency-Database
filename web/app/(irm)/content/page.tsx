import Link from 'next/link';
import { requireAccess, canAnywhere, can, divisionsFor } from '@/lib/access';
import { createClient } from '@/lib/supabase/server';
import { Badge, Empty, Flash, PageHead } from '@/components/ui';
import { fmtDate } from '@/lib/format';
import { createPostAction,importLegacyHistoryAction } from './actions';
import { PostFields } from './fields';

export default async function ContentPage({searchParams}:{searchParams:Promise<{ok?:string,error?:string,q?:string,page?:string,state?:string}>}) {
  const access=await requireAccess(),sp=await searchParams,supabase=await createClient();
  const page=Math.max(1,Math.min(1000,Number.parseInt(sp.page??'1')||1));
  const q=(sp.q??'').trim().slice(0,120).replace(/[%,_*()]/g,'');
  const state=['draft','pending_approval','approved','published','unpublished','archived'].includes(sp.state??'')?sp.state:'';
  let query=supabase.from('content_posts').select('id,title,kind,slug,category,status,published_at,display_date,division_id',{count:'exact'}).order('display_date',{ascending:false,nullsFirst:false}).order('created_at',{ascending:false}).range((page-1)*20,page*20-1);
  if(q)query=query.ilike('title','%'+q+'%');if(state)query=query.eq('status',state);
  const [{data:posts,count,error},{data:divisions}]=await Promise.all([query,supabase.from('divisions').select('id,name').order('name')]);
  const scope=divisionsFor(access,'content.create'), canCreate=canAnywhere(access,'content.create');
  const href=(p:number)=>'/content?'+new URLSearchParams({q,state:state??'',page:String(p)}).toString();
  return <>
   <PageHead title="Website publishing" sub="One authoritative archive for news, announcements, updates and blog entries. Only published records feed public websites."/>
   <Flash ok={sp.ok} error={sp.error??(error?'Content records could not be loaded.':undefined)}/>
   <section className="card stack"><h2>Content archive</h2><p className="muted">Search past articles without scrolling through the entire history.</p>
    <form className="row"><label>Search titles<input name="q" defaultValue={q}/></label><label>Status<select name="state" defaultValue={state??''}><option value="">All</option>{['draft','pending_approval','approved','published','unpublished','archived'].map(s=><option key={s}>{s}</option>)}</select></label><button className="primary">Search</button></form>
    {(posts??[]).length===0?<Empty>{error?'Unavailable.':'No matching content.'}</Empty>:<div className="scroll"><table><thead><tr><th>Post</th><th>Type</th><th>State</th><th>Published</th></tr></thead><tbody>{(posts??[]).map((p:any)=><tr key={p.id}><td><Link href={'/content/'+p.id}><b>{p.title}</b></Link><div className="muted small">{p.category??''} · {p.slug}</div></td><td>{p.kind}</td><td><Badge v={p.status}/></td><td>{fmtDate(p.display_date??p.published_at)}</td></tr>)}</tbody></table></div>}
    <div className="row">{page>1&&<Link href={href(page-1)}>Previous</Link>}<span className="muted">Page {page} · {count??0} visible records</span>{(count??0)>page*20&&<Link href={href(page+1)}>Next</Link>}</div>
   </section>
   {can(access,'content.publish')&&<section className="card stack"><h2>Recover existing website history</h2><p className="muted">The existing public website has 20 news, announcement and update records. This imports missing original addresses as drafts, including exact date labels. It never overwrites existing Hub content or publishes anything automatically.</p><form action={importLegacyHistoryAction}><button className="primary">Import missing public history as drafts</button></form></section>}
   {canCreate&&<section className="card stack"><h2>Prepare public content</h2><p className="muted">Save an explicitly public summary as a draft. Private working files and meeting minutes are never published automatically.</p><form className="stack" action={createPostAction}><label>Owning division<select name="division_id" required={scope!==null} defaultValue=""><option value="" disabled={scope!==null}>Agency-wide</option>{(divisions??[]).filter((d:any)=>scope===null||scope.includes(d.id)).map((d:any)=><option value={d.id} key={d.id}>{d.name}</option>)}</select></label><PostFields/><button className="primary">Create draft</button></form></section>}
  </>;
}
