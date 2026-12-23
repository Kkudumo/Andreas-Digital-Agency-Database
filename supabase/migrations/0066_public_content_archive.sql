-- Hub owns public content. Existing content_posts remains authoritative; this
-- read-only projection provides bounded, searchable archive pages without
-- returning draft rows, private IDs, or article bodies in list responses.
create function public_api.posts_page(p_key_hash text, p_kind text default null,
    p_division text default null, p_query text default null, p_category text default null,
    p_year integer default null, p_limit integer default 8, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 50);
        v_offset integer := greatest(coalesce(p_offset, 0), 0);
        v_query text := nullif(lower(btrim(p_query)), '');
        v_result jsonb;
begin
  perform public_api.authorize(p_key_hash, 'content.read');
  if v_offset > 100000 or length(coalesce(p_query,'')) > 160
      or length(coalesce(p_category,'')) > 80 or length(coalesce(p_division,'')) > 80
      or (p_year is not null and p_year not between 1900 and 2200)
      or (p_kind is not null and p_kind not in ('journal','news','announcement','update','editorial')) then
    raise exception 'invalid archive filter' using errcode = '22023';
  end if;
  -- Use literal substring search rather than letting '%'/'_' broaden matching.
  -- Include agency-wide published records when a division feed is requested.
  with eligible as materialized (
    select p.id, p.slug, coalesce(p.display_date, p.published_at) as sort_date
    from content_posts p left join divisions d on d.id=p.division_id
    where p.status='published' and (p.division_id is null or d.public_state='published')
      and (p_kind is null or p.kind=p_kind or (p_kind='editorial' and p.kind in ('news','announcement','update')))
      and (p_division is null or p.division_id is null or d.key=p_division)
      and (p_category is null or
        (p_category='@newsroom' and p.category like 'Newsroom: %') or
        (p_category='@corporate' and coalesce(p.category,'') not like 'Newsroom: %') or
        (p_category like '@newsroom:%' and p.category like 'Newsroom: %' and exists(
          select 1 from unnest(string_to_array(substr(p.category,length('Newsroom: ')+1),'|')) label
           where lower(btrim(label))=lower(substr(p_category,length('@newsroom:')+1)))) or
        (left(p_category,1)<>'@' and lower(p.category)=lower(p_category)))
      and (p_year is null or extract(year from coalesce(p.display_date,p.published_at) at time zone 'Africa/Windhoek')=p_year)
      and (v_query is null or strpos(lower(concat_ws(' ',p.title,p.excerpt,p.category,array_to_string(p.tags,' '))),v_query)>0)
  ), page as (
    select id,slug,sort_date from eligible order by sort_date desc nulls last,slug asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'items',coalesce((select jsonb_agg(public_api.post_dto(id)-'body' order by sort_date desc nulls last,slug asc) from page),'[]'::jsonb),
    'total',(select count(*) from eligible),
    'limit',v_limit,'offset',v_offset,
    'next_offset',case when v_offset+v_limit < (select count(*) from eligible) then v_offset+v_limit else null end
  ) into v_result;
  return v_result;
end $$;
revoke all on function public_api.posts_page(text,text,text,text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public_api.posts_page(text,text,text,text,text,integer,integer,integer) to ada_public_api;

-- Public content capability for the exact existing ADA production site identities
-- only. No preview keys, client properties, new accounts or keys are issued.
update websites set capabilities = array_append(capabilities,'content.read')
where environment='production' and is_public and status='active'
  and domain in ('www.andreasdigitalagency.com','web.andreasdigitalagency.com',
                 'tech.andreasdigitalagency.com','marketing.andreasdigitalagency.com',
                 'consulting.andreasdigitalagency.com','software.andreasdigitalagency.com',
                 'learning.andreasdigitalagency.com','academy.andreasdigitalagency.com')
  and not ('content.read'=any(capabilities));
