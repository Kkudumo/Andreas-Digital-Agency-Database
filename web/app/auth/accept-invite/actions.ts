'use server';
import {redirect} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';

const HERE='/auth/accept-invite';
function fail(message:string):never {
  redirect(HERE+'?error='+encodeURIComponent(message));
}
/** The identity provider verifies an invitation one-time code before accepting the chosen password.
 * This never grants an ADA role or changes a staff record, and never uses an admin/service key. */
export async function acceptStaffInvitation(fd:FormData) {
  const email=String(fd.get('email')??'').trim();
  const token=String(fd.get('code')??'').trim();
  const password=String(fd.get('password')??'');
  const confirm=String(fd.get('confirm')??'');
  if(!email||!/^\d{6,10}$/.test(token)||password.length<12||password.length>128||password!==confirm)
    fail('Enter the invited email, valid one-time code and matching password of at least 12 characters.');
  const supabase=await createClient();
  const {data:existing}=await supabase.auth.getUser();
  if(existing.user) fail('Sign out of the current account before accepting an invitation.');
  const {data,error}=await supabase.auth.verifyOtp({email,token,type:'invite'});
  if(error||!data.session||!data.user) fail('The invitation could not be verified. Check its expiry and code.');
  const {error:passwordError}=await supabase.auth.updateUser({password});
  // Do not allow the temporary invitation session to become a shortcut around normal MFA sign-in.
  const {error: signOutError}=await supabase.auth.signOut({scope:'local'});
  if(signOutError)fail('Sign out of this temporary session before continuing.');
  if(passwordError)fail('The invitation was verified but the password could not be saved. Contact your authorized account administrator.');
  redirect('/IMR/login?ok='+encodeURIComponent('Invitation accepted. Sign in with your own password and set up your authenticator. An ADA administrator must activate your work account.'));
}
