-- Link public summaries to an exact internal source version, WITHOUT ever
-- copying private content into the public projection. A later source version
-- is a review signal, not authorization to publish that file or its text.
alter table document_links add column source_version_id uuid references document_versions(id) on delete restrict;
create index document_links_source_version_idx on document_links(source_version_id);
comment on column document_links.source_version_id is 'Internal evidence version for an editorial reference; never included in any public post DTO.';
create function content_source_version_guard() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
  if tg_op='UPDATE' and new.source_version_id is distinct from old.source_version_id then
    raise exception 'source version cannot change; add a new reviewed reference' using errcode='42501';
  end if;
  if new.source_version_id is not null and (new.role<>'reference' or not exists(
      select 1 from document_versions where id=new.source_version_id and document_id=new.document_id)) then
    raise exception 'reference must identify a version of this document' using errcode='23514';
  end if;
  return new;
end $$;
create trigger content_source_version_guard_trg before insert or update on document_links
for each row execute function content_source_version_guard();

create function content_link_source(p_post uuid,p_doc uuid,p_version integer) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_post content_posts%rowtype; v_doc documents%rowtype; v_version uuid; v_inst text; v_link uuid;
begin
  select * into v_post from content_posts where id=p_post for update;
  if not found or not can_view_post(v_post.division_id,v_post.author_staff_id) or
    not (has_permission('content.update',v_post.division_id) or v_post.author_staff_id=current_staff_id()) then
    raise exception 'post not found or not editable' using errcode='P0002';
  end if;
  if v_post.status not in ('draft','unpublished') then raise exception 'only an unpublished draft may add source evidence' using errcode='23514'; end if;
  v_doc:=document_require(p_doc,'read');
  -- No source discovery through publication. Both content and source access,
  -- including MFA for protected source files, are independently enforced.
  if not document_can(p_doc,'edit') then raise exception 'document edit permission required' using errcode='42501'; end if;
  select id into v_version from document_versions where document_id=p_doc and version_no=p_version
    and content_purged_at is null and state<>'withdrawn'
    and (state in ('approved','signed') or uploaded_by=current_staff_id() or document_can(p_doc,'upload') or document_can(p_doc,'approve'));
  if v_version is null or coalesce((select result from document_integrity_checks where version_id=v_version order by seq desc limit 1),'match') in ('mismatch','missing') then
    raise exception 'source version unavailable' using errcode='P0002';
  end if;
  select institutional_id into v_inst from entity_registry where table_name='content_posts' and entity_id=p_post;
  if v_inst is null then raise exception 'post not registered' using errcode='P0002'; end if;
  insert into document_links(document_id,entity_institutional_id,role,source_version_id)
  values(p_doc,v_inst,'reference',v_version) returning id into v_link;
  return v_link;
end $$;
revoke all on function content_link_source(uuid,uuid,integer) from public,anon;
grant execute on function content_link_source(uuid,uuid,integer) to authenticated;
