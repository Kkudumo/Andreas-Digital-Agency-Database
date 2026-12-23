-- Harden the existing invitation-to-staff activation path; never exchange passwords.
-- Supabase Auth owns invitations and verified email. ADA owns role scope and account state.
create or replace function link_staff_account(p_staff_id uuid, p_login_email text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_staff staff%rowtype; v_user uuid;
begin
  if current_staff_id() is null or not has_permission('staff.manage_accounts')
     or coalesce(auth.jwt()->>'aal','') <> 'aal2' then
    raise exception 'Staff account administration requires an authorized, MFA-verified administrator' using errcode='42501';
  end if;
  select * into v_staff from staff where id=p_staff_id and deleted_at is null for update;
  if not found then raise exception 'Staff record not found' using errcode='P0002'; end if;
  if v_staff.id=current_staff_id() or v_staff.user_id is not null or v_staff.account_status <> 'invited'
     or v_staff.employment_status not in ('active','contractor','on_leave') then
    raise exception 'Only an eligible, unlinked invited staff record can be activated' using errcode='42501';
  end if;
  if lower(btrim(coalesce(p_login_email,''))) <> lower(btrim(v_staff.email)) then
    raise exception 'The login must match the staff work email' using errcode='42501';
  end if;
  select id into v_user from auth.users where lower(btrim(email))=lower(btrim(v_staff.email)) and email_confirmed_at is not null;
  if v_user is null then
    raise exception 'No verified login exists for this staff email; complete the authentication invitation first' using errcode='P0002';
  end if;
  if exists(select 1 from staff where user_id=v_user) then
    raise exception 'The login is already linked to a staff record' using errcode='23514';
  end if;
  update staff set user_id=v_user, account_status='active' where id=p_staff_id;
end $$;
revoke all on function link_staff_account(uuid,text) from public, anon;
grant execute on function link_staff_account(uuid,text) to authenticated;

-- Direct API updates cannot substitute a different identity or bypass the activation command.
create function staff_identity_lifecycle_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if is_untrusted_caller() then
    if tg_op='INSERT' then
      if new.user_id is not null or new.account_status <> 'invited' then
        raise exception 'Create an invited staff record; activate via the verified login command' using errcode='42501';
      end if;
    else
      if new.user_id is distinct from old.user_id or (old.user_id is not null and lower(btrim(new.email))<>lower(btrim(old.email))) then
        raise exception 'Linked login identity cannot be changed directly' using errcode='42501';
      end if;
      if new.account_status is distinct from old.account_status then
        if coalesce(auth.jwt()->>'aal','') <> 'aal2' then
          raise exception 'Verify your authenticator before changing account status' using errcode='42501';
        end if;
        if new.account_status='active' and (new.user_id is null or new.employment_status not in ('active','contractor','on_leave')) then
          raise exception 'A verified linked login and eligible employment are required' using errcode='42501';
        end if;
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function staff_identity_lifecycle_guard() from public, anon, authenticated;
create trigger staff_identity_lifecycle_guard_trg before insert or update on staff
for each row execute function staff_identity_lifecycle_guard();

-- Role assignment/revocation remains governed by existing anti-escalation and last-admin guards;
-- require verified second factor for interactive changes. Trusted migrations retain bootstrap.
create function staff_role_assurance_guard() returns trigger
language plpgsql set search_path=public,pg_temp as $$
begin
  if is_untrusted_caller() and coalesce(auth.jwt()->>'aal','') <> 'aal2' then
    raise exception 'Verify your authenticator before changing role assignments' using errcode='42501';
  end if;
  return case when tg_op='DELETE' then old else new end;
end $$;
revoke all on function staff_role_assurance_guard() from public, anon, authenticated;
create trigger staff_role_assurance_guard_trg before insert or delete on staff_roles
for each row execute function staff_role_assurance_guard();
