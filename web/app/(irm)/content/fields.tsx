export function PostFields({post}:{post?:any}) {
  const body=Array.isArray(post?.body)?post.body.filter((x:any)=>typeof x?.text==='string').map((x:any)=>x.text).join('\n\n'):'';
  return <>
  <label>Type<select name="kind" defaultValue={post?.kind??'news'}><option value="news">News</option><option value="announcement">Announcement</option><option value="update">Update</option><option value="journal">Journal / blog</option></select></label>
  <label>Title<input name="title" required maxLength={200} defaultValue={post?.title??''}/></label>
  <label>Public address (slug)<input name="slug" maxLength={120} defaultValue={post?.slug??''} placeholder="Auto-generated from title"/></label>
  <label>Public summary<textarea name="excerpt" maxLength={500} rows={3} defaultValue={post?.excerpt??''}/></label>
  <label>Category<input name="category" maxLength={80} defaultValue={post?.category??''} placeholder="Namibia, technology, agency updates…"/></label>
  <label>Public article only<textarea name="body" rows={13} maxLength={100000} defaultValue={body} placeholder="Write the approved public account. Do not paste private minutes, staff details or client material."/></label>
  <label>Public cover path / HTTPS URL<input name="cover_path" maxLength={500} defaultValue={post?.cover_path??''}/></label>
  <label>Public author / desk<input name="public_author" maxLength={160} defaultValue={post?.public_author??''}/></label>
  <label>Cover description / alt text<input name="cover_alt" maxLength={300} defaultValue={post?.cover_alt??''}/></label>
  <label>Public source URL<input name="external_url" type="url" maxLength={500} defaultValue={post?.external_url??''}/></label>
  <label className="row"><input name="featured" type="checkbox" defaultChecked={Boolean(post?.featured)}/> Feature in current news</label>
  </>;
}
