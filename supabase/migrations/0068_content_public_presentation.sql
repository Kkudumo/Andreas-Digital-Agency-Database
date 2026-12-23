-- Public-facing byline and accessible cover description are independent of
-- internal staff identity. Preserve these values when importing legacy articles.
alter table content_posts
  add column public_author text check(public_author is null or length(public_author)<=160),
  add column cover_alt text check(cover_alt is null or length(cover_alt)<=300),
  add column public_date_label text check(public_date_label is null or length(public_date_label)<=80),
  add column source_date_precision text check(source_date_precision is null or source_date_precision in ('day','month'));
comment on column content_posts.source_date_precision is 'Month-only historic labels use display_date only as an internal ordering anchor; no exact public publication date is asserted.';
create function content_presentation_guard() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
  if tg_op='UPDATE' and is_untrusted_caller()
    and old.status in ('pending_approval','approved','published')
    and (new.public_author,new.cover_alt,new.public_date_label,new.source_date_precision) is distinct from(old.public_author,old.cover_alt,old.public_date_label,old.source_date_precision)
    and not has_permission('content.publish') then
    new.status:='draft';new.approved_by:=null;new.approved_at:=null;new.published_at:=null;
    new.status_reason:='edited after approval; needs re-approval';
  end if;
  return new;
end $$;
-- Runs after the existing status guard, which remains responsible for any
-- user-supplied attempt to alter approval/status directly.
create trigger zz_content_presentation_guard_trg before update on content_posts
for each row execute function content_presentation_guard();

create or replace function public_api.post_dto(p_id uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'slug', p.slug, 'kind', p.kind, 'title', p.title, 'excerpt', p.excerpt, 'category', p.category,
    'body', p.body, 'cover', p.cover_path, 'cover_alt', p.cover_alt, 'public_author', p.public_author,
    'external_url', p.external_url, 'featured', p.featured, 'tags', to_jsonb(p.tags), 'seo_title', p.seo_title,
    'seo_description', p.seo_description, 'date_label', p.public_date_label,
    'published_at', case when p.source_date_precision='month' then null else coalesce(p.display_date,p.published_at) end,
    'division', case when d.public_state='published' then jsonb_build_object('code',d.key,'name',d.name) end))
  from content_posts p left join divisions d on d.id=p.division_id where p.id=p_id
$$;
