import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {Flash} from '@/components/ui';
import {acceptStaffInvitation} from './actions';
import {signOut} from '../../login/actions';

export const dynamic='force-dynamic';
export default async function AcceptInvite({searchParams}:{searchParams:Promise<{error?:string}>}) {
  const supabase=await createClient();
  const {data}=await supabase.auth.getUser();
  const {error}=await searchParams;
  return <main className="ada-login-page"><section className="ada-login-story">
    <div className="ada-login-story-body"><p className="ada-eyebrow">Staff onboarding</p><h1>Your own ADA account.</h1><p>Accept an invitation for the work email assigned to you. Your role and division are managed separately by authorized ADA administrators.</p></div>
  </section><section className="ada-login-panel"><div className="ada-login-form-wrap">
    <div className="ada-login-heading"><p className="ada-eyebrow">Invitation only</p><h2>Set up your account</h2><p>Use the one-time code from your ADA invitation email. Do not share your code or password with anyone.</p></div>
    <Flash error={error}/>
    {data.user?<form action={signOut}><p>Another account is signed in. Sign out before accepting a different invitation.</p><button className="ada-login-submit">Sign out</button></form>:
      <form className="ada-login-form" action={acceptStaffInvitation}>
        <label>Invited work email<input type="email" name="email" required autoComplete="username"/></label>
        <label>Invitation code<input name="code" inputMode="numeric" autoComplete="one-time-code" required minLength={6} maxLength={10}/></label>
        <label>New password<input name="password" type="password" required autoComplete="new-password" minLength={12} maxLength={128}/></label>
        <label>Confirm password<input name="confirm" type="password" required autoComplete="new-password" minLength={12} maxLength={128}/></label>
        <button type="submit" className="ada-login-submit">Accept invitation</button>
      </form>}
    <p><Link href="/IMR/login">Back to staff sign in</Link></p>
  </div></section></main>;
}
