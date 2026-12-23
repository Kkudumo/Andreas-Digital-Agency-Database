'use server';
import { createClient } from '@/lib/supabase/server';
import { call } from '@/lib/db';
import { friendly } from '@/lib/flash';

// Controlled operations only, run as the signed-in user: the Documents module decides who may register, add a version, open or download.
type Fail = { ok: false; error: string; existingId?: string };

export async function createDocument(input: { title: string; type: string; division: string; link?: string | null; classification?: string | null; description?: string | null }): Promise<{ ok: true; id: string } | Fail> {
  const title = input.title.trim();
  if (title.length < 2) return { ok: false, error: 'Give the document a title.' };
  const classification=input.classification||null;
  if(classification && !['internal','restricted','confidential'].includes(classification)) return {ok:false,error:'Choose a valid filing classification.'};
  const { data, error } = await call<{ id: string }>('document_register', { p_title: title, p_type: input.type, p_division: input.division, p_classification: classification, p_description: input.description?.trim().slice(0,1000)||null });
  if (error || !data?.id) return { ok: false, error: friendly(error) };
  if (input.link?.trim()) {
    const l = await call('document_link_add', { p_doc: data.id, p_entity: input.link.trim() });
    if (l.error) return { ok: false, error: `The document was created, but it could not be linked: ${friendly(l.error)}`, existingId:data.id };
  }
  return { ok: true, id: data.id };
}

export async function addVersion(input: { doc: string; key: string; hash: string; size: number; mime: string; filename: string; label?: string }): Promise<{ ok: true; version: number } | Fail> {
  const { data, error } = await call<{ version_no: number }>('document_add_version', { p_doc: input.doc, p_provider: 'supabase', p_key: input.key, p_hash: input.hash, p_size: input.size, p_mime: input.mime, p_filename: input.filename, p_label: input.label ?? null });
  if (error || !data) {
    if (error?.code === '23514' && /identical/i.test(error.message ?? '')) return { ok: false, error: 'Nothing has changed since the last version, so no new version was saved.' };
    return { ok: false, error: friendly(error) };
  }
  return { ok: true, version: data.version_no };
}

/** Opens (and logs) a document for reading or download, then hands back a short-lived link to the stored file. A document the caller may not open looks like one that does not exist. */
export async function openDocument(doc: string, mode: 'read' | 'download', version?: number): Promise<{ ok: true; url: string; filename: string; mime: string; version: number; state: string } | Fail> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: 'Sign in before opening a document.' };
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance?.currentLevel !== 'aal2') {
    await supabase.rpc('document_note_denied', { p_doc: doc, p_action: 'mfa_required' });
    return { ok: false, error: 'Verify your account with your authenticator before opening documents.' };
  }
  const { data, error } = await supabase.rpc('document_open', { p_doc: doc, p_mode: mode, p_version: version ?? null });
  if (error) return { ok: false, error: error.code === '55000' ? (error.message ?? 'This version is not available.') : friendly(error) };
  if (!data?.storage_key) return { ok: false, error: 'This document is not available to you.' };
  const { data: signed, error: e2 } = await supabase.storage.from('documents').createSignedUrl(data.storage_key, 120, mode === 'download' ? { download: data.filename ?? true } : undefined);
  if (e2 || !signed?.signedUrl) return { ok: false, error: 'The file could not be retrieved.' };
  return { ok: true, url: signed.signedUrl, filename: data.filename ?? 'document', mime: data.mime_type, version: data.version_no, state: data.state };
}

export type ProjectDocumentVersion = { version_no: number; state: string; label: string | null; original_filename: string | null; uploaded_at: string; size_bytes: number | null };

/** Only resolve a document listed by the caller's project_360 projection. RLS and document_open
 * independently recheck the actual file, so switching project IDs or revoking access cannot grant it. */
export async function projectDocumentPreview(projectId: string, institutionalId: string): Promise<{ ok: true; id: string; title: string; versions: ProjectDocumentVersion[] } | Fail> {
  const unavailable: Fail = { ok: false, error: 'This document is not available to you.' };
  if (!/^[0-9a-f-]{36}$/i.test(projectId) || !/^[0-9A-HJKMNP-TV-Z]{9}$/.test(institutionalId)) return unavailable;
  const { data: project } = await call<{ documents?: { document: string }[] }>('project_360', { p_project: projectId });
  if (!project?.documents?.some((entry) => entry.document === institutionalId)) return unavailable;
  const supabase = await createClient();
  const { data: entity } = await supabase.from('entity_registry').select('entity_id').eq('table_name', 'documents').eq('institutional_id', institutionalId).maybeSingle();
  if (!entity?.entity_id) return unavailable;
  const { data: doc } = await supabase.from('documents').select('id,title').eq('id', entity.entity_id).neq('status', 'disposed').maybeSingle();
  if (!doc) return unavailable;
  // Metadata discovery is not read authorization. Persist the denied attempt via the existing security case engine.
  const { data: mayRead, error: readError } = await supabase.rpc('document_can', { p_doc: doc.id, p_action: 'read' });
  if (readError || mayRead !== true) {
    await supabase.rpc('document_note_denied', { p_doc: doc.id, p_action: 'read' });
    return { ok: false, error: 'Access denied. Your account does not have permission to open this document.' };
  }
  const { data: versions, error } = await supabase.from('document_versions').select('version_no,state,label,original_filename,uploaded_at,size_bytes').eq('document_id', doc.id).order('version_no');
  if (error) return unavailable;
  return { ok: true, id: doc.id, title: doc.title, versions: (versions ?? []) as ProjectDocumentVersion[] };
}
export async function fileDocumentInProject(fd: FormData) {
  const { back } = await import('@/lib/flash');
  const { revalidatePath } = await import('next/cache');
  const doc=String(fd.get('doc')??''); const project=String(fd.get('project')??'');
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(doc)||!uuid.test(project)) back('/documents','error','Choose a valid document and project.');
  const supabase=await createClient();
  const here='/documents/'+doc;
  const {data: registry}=await supabase.from('entity_registry').select('institutional_id').eq('table_name','projects').eq('entity_id',project).maybeSingle();
  if(!registry) back(here,'error','Project not available.');
  const {error}=await supabase.rpc('document_link_add',{p_doc:doc,p_entity:registry!.institutional_id});
  if(error) back(here,'error',friendly(error));
  revalidatePath(here);revalidatePath('/documents');revalidatePath('/projects/'+project);
  back(here,'ok','Document linked to the original project folder.');
}
