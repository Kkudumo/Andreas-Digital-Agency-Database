import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAccess, can, canAnywhere } from '@/lib/access';
import { createClient } from '@/lib/supabase/server';
import { Badge, Empty, Flash, PageHead } from '@/components/ui';
import { activateStaffLogin, assignStaffRole, changeStaffAccount, revokeStaffRole } from '../actions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function StaffAccount({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{ok?:string;error?:string}>}) {
  const access=await requireAccess(); const {id}=await params; const sp=await searchParams;
  if (!UUID.test(id)) notFound();
  const supabase=await createClient();
  const {data:person}=await supabase.from('staff').select('id,ada_id,full_name,email,position:positions(title),division:divisions!primary_division_id(name),employment_status,account_status,user_id').eq('id',id).is('deleted_at',null).maybeSingle();
  if (!person) notFound();
  const staff=person as any;
  const manage=id!==access.staff.id && can(access,'staff.manage_accounts');
  const admin=id!==access.staff.id && canAnywhere(access,'roles.administer');
  const viewRoles=can(access,'roles.view') || admin;
  const [{data: assignments},{data:roles},{data:divisions},{data:aal}]=await Promise.all([
    viewRoles?supabase.from('staff_roles').select('id,division_id,role:roles(name),division:divisions(name),reason').eq('staff_id',id):Promise.resolve({data:[]}),
    admin?supabase.from('roles').select('id,name,key').order('name'):Promise.resolve({data:[]}),
    admin?supabase.from('divisions').select('id,name').eq('is_active',true).order('name'):Promise.resolve({data:[]}),
    supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  ]);
  const verified=aal?.currentLevel==='aal2';
  const scopes=(divisions??[]).filter((d:any)=>can(access,'roles.administer',d.id));
  return <>
    <PageHead title={staff.full_name} sub={`${staff.ada_id} · ${staff.position?.title??'Staff'} · ${staff.division?.name??'Unassigned division'}`}/>
    <Flash error={sp.error} ok={sp.ok}/>
    <section className="card stack">
      <h2>Account lifecycle</h2><p>{staff.email}</p>
      <p>Employment: <Badge v={staff.employment_status}/> · Account: <Badge v={staff.account_status}/></p>
      <p className="muted small">Each employee has an individual identity. Passwords are never collected in ADA Hub.</p>
      {(manage||admin)&&!verified&&<p className="flash error">Account and role changes require <Link href="/mfa">authenticator verification</Link>.</p>}
      {manage&&staff.account_status==='invited'&&!staff.user_id&&<>
        <ol><li>Create this employee's authentication invitation in the authorized Supabase Authentication console using exactly the work email above.</li><li>Let the employee accept and verify their own email.</li><li>Assign only the role and division their job requires, then activate the verified login below.</li></ol>
        <form action={activateStaffLogin}><input type="hidden" name="staff" value={id}/><button className="primary" disabled={!verified}>Activate verified login</button></form>
        <p className="muted small">This does not send an invitation or create a password. No access exists until the named identity is linked.</p>
      </>}
      {manage&&staff.user_id&&['active','suspended'].includes(staff.account_status)&&<form action={changeStaffAccount}>
        <input type="hidden" name="staff" value={id}/><input type="hidden" name="state" value={staff.account_status==='active'?'suspended':'active'}/>
        <button type="submit" disabled={!verified}>{staff.account_status==='active'?'Suspend account access':'Restore account access'}</button>
      </form>}
    </section>
    {viewRoles&&<section className="card stack">
      <h2>Assigned roles</h2>
      {!(assignments??[]).length?<Empty>No roles assigned.</Empty>:<div className="scroll"><table><thead><tr><th>Role</th><th>Scope</th><th>Reason</th><th></th></tr></thead><tbody>
      {(assignments??[]).map((a:any)=><tr key={a.id}><td>{a.role?.name}</td><td>{a.division?.name??'Organization-wide'}</td><td>{a.reason??'—'}</td><td>
        {admin&&can(access,'roles.administer',a.division_id)&&<form action={revokeStaffRole}><input type="hidden" name="staff" value={id}/><input type="hidden" name="assignment" value={a.id}/><button disabled={!verified}>Remove</button></form>}
      </td></tr>)}
      </tbody></table></div>}
      {admin&&<form action={assignStaffRole} className="stack">
        <input type="hidden" name="staff" value={id}/>
        <div className="row"><label>Role<select name="role" required defaultValue=""><option value="" disabled>Select role</option>{(roles??[]).map((r:any)=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Scope<select name="division" required defaultValue=""><option value="" disabled>Select division</option>{scopes.map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}{can(access,'roles.administer')&&<option value="organization">Organization-wide</option>}</select></label></div>
        <label>Reason<input name="reason" required maxLength={300} placeholder="Approved responsibilities and scope"/></label>
        <button className="primary" disabled={!verified}>Assign role</button>
        <p className="muted small">The database rejects self-escalation and any permissions you do not already hold. Choose organization-wide only for genuine company-wide duties.</p>
      </form>}
    </section>}
    <p><Link href="/staff">← Staff directory</Link> · <Link href="/access">Access control</Link></p>
  </>;
}
