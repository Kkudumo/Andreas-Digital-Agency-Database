-- 0062: require the authenticated factor assurance for protected CONTENT, not metadata.
-- Supabase issues the signed aal claim; never trust user-editable metadata.
-- Extend storage policies to exactly the referenced, eligible version, rather than just the first path segment.
create or replace function document_can_row(p_doc uuid, p_owner uuid, p_division uuid, p_class data_classification, p_critical boolean, p_client_deleted boolean,
                                 p_status document_status, p_action text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  -- classification and soft-deleted clients apply to every action; every action also needs the right to know the document exists
  if not coalesce(classification_visible(p_class) and (not p_client_deleted or has_permission('records.view_deleted')), false) then return false; end if;
  if not document_gate(p_doc, p_owner, p_division, p_critical, 'view') then return false; end if;
  if p_action in ('view', 'discover') then return true; end if;
  -- Approved metadata may remain visible, but protected content requires an AAL2 session.
  if p_action in ('read', 'download') and (p_critical or p_class in ('restricted', 'confidential'))
     and coalesce(auth.jwt()->>'aal', '') <> 'aal2' then return false; end if;
  if p_status = 'disposed' then return false; end if;
  if p_status = 'archived' and p_action not in ('read', 'download', 'restore', 'request_disposal', 'dispose') then return false; end if;
  if p_status = 'active' and p_action in ('restore', 'request_disposal', 'dispose') then return false; end if;
  return coalesce(document_gate(p_doc, p_owner, p_division, p_critical, p_action), false);
end $$;

-- Read eligibility is consistent with document_open. INSERT remains possible BEFORE version registration:
-- it is a write-once pending upload, which is not readable until the authoritative version is recorded.
create or replace function public.document_storage_can(p_name text, p_action text) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_doc uuid; v_ref_count bigint;
begin
  if p_name is null or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(docx|xlsx|pdf)$' then return false; end if;
  v_doc := split_part(p_name, '/', 1)::uuid;
  if p_action = 'upload' then return public.document_can(v_doc, 'upload'); end if;
  if p_action <> 'read' or not public.document_can(v_doc, 'read') then return false; end if;
  -- Ambiguous duplicate pointers must not be served by this path. Remediate them through controlled version relocation.
  select count(*) into v_ref_count from public.document_versions v where v.document_id=v_doc and v.storage_provider='supabase' and v.storage_key=p_name;
  if v_ref_count <> 1 then return false; end if;
  return exists (
    select 1 from public.document_versions v
    where v.document_id=v_doc and v.storage_provider='supabase' and v.storage_key=p_name
      and v.content_purged_at is null and v.state <> 'withdrawn'
      and (v.state in ('approved','signed') or public.document_can(v_doc,'upload') or public.document_can(v_doc,'approve') or v.uploaded_by is not distinct from public.current_staff_id())
      and coalesce((select i.result from public.document_integrity_checks i where i.version_id=v.id order by i.seq desc limit 1),'match') not in ('mismatch','missing')
  );
end $$;
revoke execute on function public.document_storage_can(text,text) from public, anon;
grant execute on function public.document_storage_can(text,text) to authenticated;
comment on function public.document_storage_can(text,text) is 'Read a registered eligible version only; deny withdrawn, purged, integrity-failed, or ambiguous paths. Upload requires existing document policy. Protected content requires AAL2.';
