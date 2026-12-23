'use server';
import { revalidatePath } from 'next/cache';
import { requireAccess, can } from '@/lib/access';
import { createClient } from '@/lib/supabase/server';
import { back, friendly } from '@/lib/flash';
import { str } from '@/lib/format';

export async function createStaff(fd: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from('staff').insert({
    full_name: str(fd.get('full_name')),
    email: str(fd.get('email')),
    work_phone: str(fd.get('work_phone')),
    position_id: str(fd.get('position_id')),
    primary_division_id: str(fd.get('primary_division_id')),
    start_date: str(fd.get('start_date')),
  });
  if (error) back('/staff/new', 'error', friendly(error));
  revalidatePath('/staff');
  back('/staff', 'ok', 'Staff record created.');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function staffId(fd: FormData): string {
  const id = str(fd.get('staff')) ?? '';
  if (!UUID.test(id)) back('/staff', 'error', 'Choose a valid staff record.');
  return id;
}
async function adminContext(id: string, permission: string, division?: string | null) {
  const access = await requireAccess();
  const here = '/staff/' + id;
  if (access.staff.id === id || !can(access, permission, division)) back(here, 'error', 'This change is not permitted.');
  const supabase = await createClient();
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance?.currentLevel !== 'aal2') back(here, 'error', 'Verify your authenticator before changing access.');
  return { supabase, here };
}
export async function activateStaffLogin(fd: FormData) {
  const id = staffId(fd);
  const { supabase, here } = await adminContext(id, 'staff.manage_accounts');
  const { data: staff } = await supabase.from('staff').select('email').eq('id', id).is('deleted_at', null).maybeSingle();
  if (!staff) back(here, 'error', 'Staff record not found.');
  const { error } = await supabase.rpc('link_staff_account', { p_staff_id: id, p_login_email: staff.email });
  if (error) back(here, 'error', friendly(error));
  revalidatePath('/staff'); revalidatePath(here); revalidatePath('/access');
  back(here, 'ok', 'Verified staff login activated.');
}
export async function changeStaffAccount(fd: FormData) {
  const id = staffId(fd);
  const state = str(fd.get('state'));
  const { supabase, here } = await adminContext(id, 'staff.manage_accounts');
  if (state !== 'active' && state !== 'suspended') back(here, 'error', 'Choose a valid account action.');
  const from = state === 'active' ? 'suspended' : 'active';
  const { data, error } = await supabase.from('staff').update({ account_status: state }).eq('id', id).eq('account_status', from).is('deleted_at', null).select('id').maybeSingle();
  if (error || !data) back(here, 'error', error ? friendly(error) : 'The account is no longer in the expected state.');
  revalidatePath('/staff'); revalidatePath(here); revalidatePath('/access');
  back(here, 'ok', state === 'active' ? 'Staff access restored.' : 'Staff access suspended.');
}
export async function assignStaffRole(fd: FormData) {
  const id = staffId(fd);
  const role = str(fd.get('role')); const scope = str(fd.get('division')); const division = scope === 'organization' ? null : scope; const reason = str(fd.get('reason'));
  if (!role || !UUID.test(role) || !scope || (division && !UUID.test(division)) || !reason) back('/staff/' + id, 'error', 'Select a role, scope and reason.');
  const { supabase, here } = await adminContext(id, 'roles.administer', division);
  const { error } = await supabase.from('staff_roles').insert({ staff_id: id, role_id: role, division_id: division, reason });
  if (error) back(here, 'error', friendly(error));
  revalidatePath(here); revalidatePath('/staff'); revalidatePath('/access');
  back(here, 'ok', 'Role assigned in the selected scope.');
}
export async function revokeStaffRole(fd: FormData) {
  const id = staffId(fd); const assignment = str(fd.get('assignment'));
  if (!assignment || !UUID.test(assignment)) back('/staff/' + id, 'error', 'Choose an existing assignment.');
  const access = await requireAccess(); const supabase = await createClient();
  const { data } = await supabase.from('staff_roles').select('division_id').eq('id', assignment).eq('staff_id', id).maybeSingle();
  if (!data || !can(access, 'roles.administer', data.division_id)) back('/staff/' + id, 'error', 'Role assignment not available.');
  const { here } = await adminContext(id, 'roles.administer', data.division_id);
  const { data: removed, error } = await supabase.from('staff_roles').delete().eq('id', assignment).eq('staff_id', id).select('id').maybeSingle();
  if (error || !removed) back(here, 'error', error ? friendly(error) : 'Role assignment not available.');
  revalidatePath(here); revalidatePath('/staff'); revalidatePath('/access');
  back(here, 'ok', 'Role assignment removed.');
}
