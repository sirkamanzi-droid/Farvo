import { useEffect, useMemo, useState } from 'react';
import type { ElementType, FormEvent, ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import {
  UserRound, Building2, BadgeCheck, Loader2, AlertCircle, LogOut,
  BellRing, Clock3, ShieldCheck, MessageCircle, CheckCircle2, ChevronRight,
  ArrowLeft, Languages, LockKeyhole, LifeBuoy, Mail, Phone, Eye, EyeOff
} from 'lucide-react';

type FarmerProfile = {
  full_name: string;
  cooperative_name: string;
  farmer_code: string;
  phone_number: string | null;
  preferred_language: string;
  preferred_channel: string;
  preferred_contact_time: string | null;
  privacy_consent_at: string | null;
  proactive_contact_consent_at: string | null;
};

type Panel = 'overview' | 'profile' | 'cooperative' | 'communication' | 'language' | 'security' | 'privacy' | 'support';

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'lg', label: 'Luganda' },
  { value: 'nyn', label: 'Runyankole / Runyakitara' },
  { value: 'cgg', label: 'Rukiga' },
  { value: 'sw', label: 'Swahili' },
  { value: 'ach', label: 'Luo / Acholi' },
  { value: 'teo', label: 'Ateso' },
  { value: 'other', label: 'Other' },
];

function formatDate(value: string | null | undefined) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

function PanelCard({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-white/[0.08] bg-[#142F22] p-4">{children}</div>;
}

function SettingRow({ icon: Icon, title, description, value, onClick }: {
  icon: ElementType; title: string; description: string; value?: string; onClick: () => void;
}) {
  return <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-xl px-3 py-3.5 text-left transition hover:bg-white/[0.045] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#719579]">
    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.045] text-[#A8D9AE]"><Icon className="h-[19px] w-[19px]"/></span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-white">{title}</span>
      <span className="mt-0.5 block text-xs leading-5 text-[#A3B899]">{description}</span>
    </span>
    {value && <span className="hidden max-w-[100px] truncate text-xs text-[#A3B899] sm:block">{value}</span>}
    <ChevronRight className="h-4 w-4 shrink-0 text-[#78917F]"/>
  </button>;
}

export default function AccountScreen() {
  const [profile, setProfile] = useState<FarmerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<Panel>('overview');
  const [email, setEmail] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [preferenceError, setPreferenceError] = useState('');
  const [preferenceNotice, setPreferenceNotice] = useState('');
  const [preferredTime, setPreferredTime] = useState('');
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageNotice, setLanguageNotice] = useState('');
  const [languageError, setLanguageError] = useState('');
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [whatsappWaId, setWhatsappWaId] = useState<string | null>(null);
  const [whatsappCode, setWhatsappCode] = useState<string | null>(null);
  const [whatsappBusinessNumber, setWhatsappBusinessNumber] = useState<string | null>(null);
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [whatsappError, setWhatsappError] = useState('');
  const [whatsappNotice, setWhatsappNotice] = useState('');
  const [whatsappProactiveAvailable, setWhatsappProactiveAvailable] = useState(false);
  const [whatsappProactiveEnabled, setWhatsappProactiveEnabled] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordNotice, setPasswordNotice] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  const updatesEnabled = useMemo(
    () => Boolean(profile?.proactive_contact_consent_at) && profile?.preferred_channel === 'in_app',
    [profile]
  );

  useEffect(() => {
    let cancelled = false;
    async function loadAccount() {
      setLoading(true);
      setError('');
      const [{ data, error: requestError }, { data: authData, error: authError }] = await Promise.all([
        supabase.rpc('get_my_farmer_account'),
        supabase.auth.getUser(),
      ]);
      if (cancelled) return;
      if (requestError || authError) {
        setError('Could not load your account. Please refresh and try again.');
        setLoading(false);
        return;
      }
      const row = Array.isArray(data) ? data[0] : null;
      if (!row) {
        setError('No farmer profile was found for this sign-in. Please contact your cooperative.');
        setLoading(false);
        return;
      }
      const loaded = { ...row, cooperative_name: row.cooperative_name } as FarmerProfile;
      setProfile(loaded);
      setPreferredTime((loaded.preferred_contact_time || '').slice(0, 5));
      setEmail(authData.user?.email || '');
      setEmailVerified(Boolean(authData.user?.email_confirmed_at));
      setLoading(false);
    }
    void loadAccount();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadWhatsAppStatus() {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      try {
        const response = await fetch('/api/farm-decision?channel=whatsapp-link', {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'status' }), cache: 'no-store',
        });
        const result = await response.json();
        if (!cancelled && response.ok) {
          setWhatsappConnected(Boolean(result.connected));
          setWhatsappWaId(typeof result.waId === 'string' ? result.waId : null);
          setWhatsappProactiveAvailable(Boolean(result.proactiveAvailable));
          setWhatsappProactiveEnabled(Boolean(result.proactiveEnabled));
        }
      } catch { /* The rest of the account remains available when WhatsApp is offline. */ }
    }
    void loadWhatsAppStatus();
    return () => { cancelled = true; };
  }, []);

  async function handleSignOut() {
    setSigningOut(true);
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError('Could not sign out. Please try again.');
      setSigningOut(false);
    }
  }

  async function refreshWhatsAppStatus() {
    setWhatsappBusy(true); setWhatsappError('');
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) { setWhatsappError('Your session expired. Sign in again.'); setWhatsappBusy(false); return; }
    try {
      const response = await fetch('/api/farm-decision?channel=whatsapp-link', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'status' }), cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not refresh WhatsApp status.');
      setWhatsappConnected(Boolean(result.connected));
      setWhatsappWaId(typeof result.waId === 'string' ? result.waId : null);
      setWhatsappProactiveAvailable(Boolean(result.proactiveAvailable));
      setWhatsappProactiveEnabled(Boolean(result.proactiveEnabled));
      if (result.connected) setWhatsappCode(null);
    } catch (err) {
      setWhatsappError(err instanceof Error ? err.message : 'Could not refresh WhatsApp status.');
    } finally { setWhatsappBusy(false); }
  }

  async function setWhatsAppProactiveConsent(enabled: boolean) {
    setWhatsappBusy(true); setWhatsappError(''); setWhatsappNotice('');
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) { setWhatsappError('Your session expired. Sign in again.'); setWhatsappBusy(false); return; }
    try {
      const response = await fetch('/api/farm-decision?channel=whatsapp-link', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-proactive-consent', enabled }), cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'WhatsApp alert preference could not be updated.');
      setWhatsappProactiveEnabled(Boolean(result.proactiveEnabled));
      setWhatsappNotice(enabled ? 'WhatsApp farm alerts are enabled.' : 'WhatsApp farm alerts are disabled. You can still message Kato.');
    } catch (err) {
      setWhatsappError(err instanceof Error ? err.message : 'WhatsApp alert preference could not be updated.');
    } finally { setWhatsappBusy(false); }
  }

  async function manageWhatsApp(action: 'create' | 'disconnect') {
    setWhatsappBusy(true); setWhatsappError(''); setWhatsappNotice('');
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) { setWhatsappError('Your session expired. Sign in again.'); setWhatsappBusy(false); return; }
    try {
      const response = await fetch('/api/farm-decision?channel=whatsapp-link', {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }), cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'WhatsApp could not be updated.');
      if (action === 'create') {
        setWhatsappCode(result.code);
        setWhatsappBusinessNumber(result.businessNumber || null);
        setWhatsappNotice('Your one-time link code is ready. It expires in 10 minutes.');
      } else {
        setWhatsappConnected(false); setWhatsappWaId(null); setWhatsappCode(null);
        setWhatsappProactiveEnabled(false); setWhatsappProactiveAvailable(false);
        setWhatsappNotice('WhatsApp has been disconnected from this account.');
      }
    } catch (err) {
      setWhatsappError(err instanceof Error ? err.message : 'WhatsApp could not be updated.');
    } finally { setWhatsappBusy(false); }
  }

  async function saveCommunicationPreferences(enabled: boolean) {
    setSavingPreferences(true); setPreferenceError(''); setPreferenceNotice('');
    const { data, error: saveError } = await supabase.rpc('update_my_farmer_communication_preferences', {
      p_enabled: enabled,
      p_preferred_contact_time: preferredTime || null,
    });
    if (saveError) {
      setPreferenceError('Your communication preference could not be saved. Nothing has changed.');
      setSavingPreferences(false);
      return;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      setPreferenceError('We could not confirm the saved preference. Refresh and try again.');
      setSavingPreferences(false);
      return;
    }
    setProfile(current => current ? {
      ...current,
      proactive_contact_consent_at: row.proactive_contact_consent_at,
      preferred_channel: row.preferred_channel,
      preferred_contact_time: row.preferred_contact_time,
    } : current);
    setPreferenceNotice(enabled ? 'In-app farm updates are enabled.' : 'In-app farm updates are off.');
    setSavingPreferences(false);
  }

  async function saveLanguage(value: string) {
    setSavingLanguage(true); setLanguageError(''); setLanguageNotice('');
    const { data, error: saveError } = await supabase.rpc('update_my_farmer_language', { p_preferred_language: value });
    if (saveError || data !== value) {
      setLanguageError('Your language preference could not be saved. Please try again.');
      setSavingLanguage(false);
      return;
    }
    setProfile(current => current ? { ...current, preferred_language: value } : current);
    setLanguageNotice('Your preferred language has been saved.');
    setSavingLanguage(false);
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError(''); setPasswordNotice('');
    if (newPassword.length < 12) { setPasswordError('Use at least 12 characters for your new password.'); return; }
    if (newPassword !== confirmPassword) { setPasswordError('The new passwords do not match.'); return; }
    setChangingPassword(true);
    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
      current_password: currentPassword,
    });
    if (updateError) {
      setPasswordError(updateError.message.toLowerCase().includes('current') ? 'Your current password could not be verified. Check it and try again.' : 'Your password could not be changed. Please try again.');
    } else {
      setPasswordNotice('Your password has been changed.');
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
    }
    setChangingPassword(false);
  }

  const initials = (profile?.full_name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join('');
  const languageLabel = LANGUAGES.find(language => language.value === profile?.preferred_language)?.label || profile?.preferred_language || 'Not set';

  if (loading) return <section className="mx-auto flex min-h-[50vh] max-w-xl items-center justify-center gap-3 text-sm text-[#A3B899]"><Loader2 className="h-5 w-5 animate-spin"/>Loading your account…</section>;
  if (error && !profile) return <section className="mx-auto max-w-xl rounded-2xl border border-red-300/20 bg-red-500/10 p-5 text-sm text-red-100"><AlertCircle className="mb-2 h-5 w-5"/>{error}<button type="button" onClick={()=>window.location.reload()} className="mt-4 block rounded-xl bg-white/10 px-4 py-2 font-semibold text-white">Refresh account</button></section>;

  const back = () => setPanel('overview');
  const heading: Record<Exclude<Panel, 'overview'>, string> = {
    profile: 'Personal details', cooperative: 'Cooperative membership', communication: 'Communication',
    language: 'Preferred language', security: 'Security', privacy: 'Privacy', support: 'Help & support',
  };

  return <section className="mx-auto w-full max-w-xl space-y-4 pb-4 text-white">
    {panel !== 'overview' ? (
      <div className="mb-2 flex items-center gap-3">
        <button type="button" onClick={back} aria-label="Back to account" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.04] text-white"><ArrowLeft className="h-5 w-5"/></button>
        <div><p className="text-xs font-medium text-[#A3B899]">MY ACCOUNT</p><h1 className="text-xl font-bold">{heading[panel]}</h1></div>
      </div>
    ) : (
      <div className="pb-1"><p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#A3B899]">Your space</p><h1 className="mt-1 text-3xl font-bold tracking-tight">My Account</h1><p className="mt-1 text-sm text-[#A3B899]">Your details and account preferences.</p></div>
    )}

    {panel === 'overview' && <>
      <PanelCard>
        <div className="flex items-center gap-3">
          <div className="flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#315B40] text-lg font-bold text-white">{initials || <UserRound className="h-6 w-6"/>}</div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold text-white">{profile?.full_name}</h2>
            <p className="truncate text-xs text-[#A3B899]">{email || 'Email not available'}</p>
            <p className="mt-1 text-[11px] text-[#A3B899]">{profile?.cooperative_name}</p>
          </div>
          <BadgeCheck className="h-5 w-5 shrink-0 text-[#83C58D]"/>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-white/[0.08] pt-3">
          <div><p className="text-[10px] uppercase tracking-wider text-[#8EA594]">Farmer ID</p><p className="mt-1 truncate font-mono text-sm font-semibold text-white">{profile?.farmer_code}</p></div>
          <div><p className="text-[10px] uppercase tracking-wider text-[#8EA594]">Preferred language</p><p className="mt-1 truncate text-sm font-semibold text-white">{languageLabel}</p></div>
        </div>
      </PanelCard>

      <div className="space-y-2">
        <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8EA594]">Your details</p>
        <PanelCard><div className="divide-y divide-white/[0.07]">
          <SettingRow icon={UserRound} title="Personal details" description="Your name, email and phone number" onClick={()=>setPanel('profile')}/>
          <SettingRow icon={Building2} title="Cooperative membership" description="Your cooperative and farmer ID" onClick={()=>setPanel('cooperative')}/>
        </div></PanelCard>
      </div>

      <div className="space-y-2">
        <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8EA594]">Preferences</p>
        <PanelCard><div className="divide-y divide-white/[0.07]">
          <SettingRow icon={MessageCircle} title="Communication" description="WhatsApp and farm update preferences" value={whatsappConnected ? 'WhatsApp linked' : 'Manage updates'} onClick={()=>setPanel('communication')}/>
          <SettingRow icon={Languages} title="Language" description="Choose the language Omulimi uses" value={languageLabel} onClick={()=>setPanel('language')}/>
        </div></PanelCard>
      </div>

      <div className="space-y-2">
        <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8EA594]">Account & support</p>
        <PanelCard><div className="divide-y divide-white/[0.07]">
          <SettingRow icon={LockKeyhole} title="Security" description="Change your password and check sign-in status" onClick={()=>setPanel('security')}/>
          <SettingRow icon={ShieldCheck} title="Privacy" description="How your account and farm information is used" onClick={()=>setPanel('privacy')}/>
          <SettingRow icon={LifeBuoy} title="Help & support" description="Get help with your Omulimi account" onClick={()=>setPanel('support')}/>
        </div></PanelCard>
      </div>
      <button type="button" onClick={()=>void handleSignOut()} disabled={signingOut} className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.045] px-4 py-3.5 text-sm font-semibold text-[#E5B0A6] transition hover:bg-white/[0.08] disabled:opacity-60">
        {signingOut ? <Loader2 className="h-4 w-4 animate-spin"/> : <LogOut className="h-4 w-4"/>}{signingOut ? 'Signing out…' : 'Sign out'}
      </button>
    </>}

    {panel === 'profile' && <PanelCard>
      <p className="mb-3 text-sm text-[#A3B899]">These details are read from your registered farmer account.</p>
      {[
        { icon: UserRound, label: 'Full name', value: profile?.full_name || 'Not provided' },
        { icon: Mail, label: 'Email address', value: email || 'Not available' },
        { icon: Phone, label: 'Phone number', value: profile?.phone_number || 'Not provided' },
      ].map(item=><div key={item.label} className="flex items-start gap-3 border-b border-white/[0.07] py-4 last:border-0"><item.icon className="mt-0.5 h-4 w-4 text-[#A8D9AE]"/><div className="min-w-0"><p className="text-xs text-[#A3B899]">{item.label}</p><p className="mt-1 break-all text-sm font-semibold text-white">{item.value}</p></div></div>)}
      <p className="mt-3 text-xs leading-5 text-[#8EA594]">To correct your registered name or phone number, ask your cooperative to update and verify your farmer record.</p>
    </PanelCard>}

    {panel === 'cooperative' && <PanelCard>
      <div className="flex items-center gap-3"><Building2 className="h-6 w-6 text-[#A8D9AE]"/><div><p className="text-xs text-[#A3B899]">Registered cooperative</p><h2 className="mt-1 text-lg font-bold">{profile?.cooperative_name}</h2></div></div>
      <div className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.035] p-3"><p className="text-xs text-[#A3B899]">Your farmer ID</p><p className="mt-1 font-mono text-xl font-bold tracking-wide">{profile?.farmer_code}</p></div>
      <p className="mt-3 text-xs leading-5 text-[#8EA594]">This cooperative link is read from your registered farmer record. Membership changes must be confirmed by the cooperative.</p>
    </PanelCard>}

    {panel === 'communication' && <>
      <PanelCard>
        <div className="flex items-start gap-3"><MessageCircle className="mt-0.5 h-5 w-5 text-[#A8D9AE]"/><div><h2 className="font-semibold">WhatsApp connection</h2><p className="mt-1 text-xs leading-5 text-[#A3B899]">Link WhatsApp to use Kato with your existing Omulimi farmer account. Linking does not automatically allow proactive messages.</p></div></div>
        {whatsappConnected ? <div className="mt-4 rounded-xl border border-[#78B887]/25 bg-[#78B887]/10 p-3">
          <p className="text-sm font-semibold text-[#BDE6C2]">WhatsApp connected</p>
          <p className="mt-1 text-xs text-[#A3B899]">Linked number ending {whatsappWaId ? whatsappWaId.slice(-4) : '••••'}.</p>
          {whatsappProactiveAvailable ? <label className="mt-3 flex items-start gap-3 rounded-xl border border-white/[0.08] bg-black/10 p-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[#70BD78]" checked={whatsappProactiveEnabled} disabled={whatsappBusy} onChange={event=>void setWhatsAppProactiveConsent(event.target.checked)}/><span><strong>Allow WhatsApp farm alerts</strong><span className="mt-1 block text-xs leading-5 text-[#A3B899]">Optional verified farm updates. You can switch this off at any time.</span></span></label> : <p className="mt-3 text-xs leading-5 text-[#A3B899]">Proactive WhatsApp alerts are not activated yet. They remain off until the approved message template is configured.</p>}
          <div className="mt-3 flex gap-2"><button type="button" disabled={whatsappBusy} onClick={()=>void refreshWhatsAppStatus()} className="min-h-10 rounded-xl border border-white/15 px-3 text-xs font-semibold">Refresh status</button><button type="button" disabled={whatsappBusy} onClick={()=>void manageWhatsApp('disconnect')} className="min-h-10 rounded-xl border border-white/15 px-3 text-xs font-semibold text-[#E5B0A6]">Disconnect</button></div>
        </div> : <div className="mt-4"><button type="button" disabled={whatsappBusy} onClick={()=>void manageWhatsApp('create')} className="min-h-11 rounded-xl bg-[#34A853] px-4 text-sm font-bold text-[#092012] disabled:opacity-50">{whatsappBusy ? 'Please wait…' : 'Connect WhatsApp'}</button>
          {whatsappCode && <div className="mt-3 rounded-xl border border-white/[0.1] bg-black/10 p-3"><p className="text-xs text-[#A3B899]">One-time linking code</p><p className="mt-1 font-mono text-2xl font-bold tracking-[0.2em]">{whatsappCode}</p><p className="mt-2 text-xs leading-5 text-[#A3B899]">Send <strong>LINK {whatsappCode}</strong> to the official Omulimi WhatsApp number: <strong>{whatsappBusinessNumber}</strong>. This code expires in 10 minutes.</p><button type="button" onClick={()=>void refreshWhatsAppStatus()} className="mt-3 min-h-10 rounded-xl border border-white/15 px-3 text-xs font-semibold">I sent it — refresh status</button></div>}
        </div>}
        {whatsappError && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-200">{whatsappError}</p>}
        {whatsappNotice && <p role="status" className="mt-3 rounded-xl bg-[#78B887]/10 p-3 text-xs text-[#BDE6C2]">{whatsappNotice}</p>}
      </PanelCard>

      <PanelCard>
        <div className="flex items-start gap-3"><BellRing className="mt-0.5 h-5 w-5 text-[#A8D9AE]"/><div><h2 className="font-semibold">In-app farm updates</h2><p className="mt-1 text-xs leading-5 text-[#A3B899]">Choose whether Omulimi can send optional proactive farm intelligence updates inside the app.</p></div></div>
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.035] p-3"><div><p className="text-sm font-semibold">{updatesEnabled ? 'Farm updates are on' : 'Farm updates are off'}</p><p className="mt-1 text-xs text-[#A3B899]">{updatesEnabled ? 'You have allowed proactive in-app updates.' : 'No proactive in-app updates will be sent.'}</p></div><button type="button" role="switch" aria-checked={updatesEnabled} aria-label="Allow proactive in-app farm updates" disabled={savingPreferences} onClick={()=>void saveCommunicationPreferences(!updatesEnabled)} className={`relative h-8 w-14 shrink-0 rounded-full transition disabled:opacity-60 ${updatesEnabled ? 'bg-[#34A853]' : 'bg-white/20'}`}><span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${updatesEnabled ? 'left-7' : 'left-1'}`}/></button></div>
        <div className="mt-4"><label htmlFor="preferred-contact-time" className="flex items-center gap-2 text-sm font-semibold"><Clock3 className="h-4 w-4 text-[#A8D9AE]"/>Preferred contact time</label><div className="mt-2 flex flex-wrap gap-2"><input id="preferred-contact-time" type="time" value={preferredTime} onChange={event=>setPreferredTime(event.target.value)} className="min-h-11 rounded-xl border border-white/15 bg-[#0E2319] px-3 text-sm text-white"/><button type="button" disabled={savingPreferences || !preferredTime || preferredTime === (profile?.preferred_contact_time || '').slice(0,5)} onClick={()=>void saveCommunicationPreferences(updatesEnabled)} className="min-h-11 rounded-xl bg-white/10 px-4 text-xs font-semibold text-white disabled:opacity-40">{savingPreferences ? 'Saving…' : 'Save time'}</button></div><p className="mt-2 text-[11px] leading-5 text-[#8EA594]">This preference is used by scheduled channels when available. In-app inbox updates are not delayed until this time.</p></div>
        {preferenceError && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-200">{preferenceError}</p>}
        {preferenceNotice && <p role="status" className="mt-3 flex items-center gap-2 rounded-xl bg-[#78B887]/10 p-3 text-xs text-[#BDE6C2]"><CheckCircle2 className="h-4 w-4 shrink-0"/>{preferenceNotice}</p>}
      </PanelCard>
    </>}

    {panel === 'language' && <PanelCard>
      <Languages className="h-6 w-6 text-[#A8D9AE]"/><h2 className="mt-2 font-semibold">Your preferred language</h2><p className="mt-1 text-xs leading-5 text-[#A3B899]">Choose the language you prefer for Omulimi. Some content may still be shown in English while translations improve.</p>
      <label htmlFor="account-language" className="mt-4 block text-xs font-semibold text-[#A3B899]">Language</label>
      <select id="account-language" value={profile?.preferred_language || ''} disabled={savingLanguage} onChange={event=>void saveLanguage(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-white/15 bg-[#0E2319] px-3 text-sm text-white">
        {LANGUAGES.map(language=><option key={language.value} value={language.value}>{language.label}</option>)}
      </select>
      {savingLanguage && <p className="mt-3 text-xs text-[#A3B899]">Saving preference…</p>}
      {languageError && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-200">{languageError}</p>}
      {languageNotice && <p role="status" className="mt-3 rounded-xl bg-[#78B887]/10 p-3 text-xs text-[#BDE6C2]">{languageNotice}</p>}
    </PanelCard>}

    {panel === 'security' && <>
      <PanelCard>
        <div className="flex items-center justify-between gap-3"><div><p className="text-xs text-[#A3B899]">Sign-in email</p><p className="mt-1 break-all text-sm font-semibold">{email || 'Not available'}</p></div><span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${emailVerified ? 'bg-[#78B887]/15 text-[#BDE6C2]' : 'bg-amber-400/10 text-amber-200'}`}>{emailVerified ? 'Verified' : 'Not verified'}</span></div>
        <p className="mt-3 text-xs leading-5 text-[#8EA594]">Email verification status is read from your signed-in authentication account.</p>
      </PanelCard>
      <PanelCard>
        <div className="flex items-center gap-2"><LockKeyhole className="h-5 w-5 text-[#A8D9AE]"/><h2 className="font-semibold">Change password</h2></div>
        <p className="mt-1 text-xs leading-5 text-[#A3B899]">Confirm your current password and choose a new one with at least 12 characters.</p>
        <form onSubmit={event=>void changePassword(event)} className="mt-4 space-y-3">
          <div><label htmlFor="current-password" className="mb-1 block text-xs font-medium text-[#A3B899]">Current password</label><input id="current-password" type={showPasswords?'text':'password'} autoComplete="current-password" required value={currentPassword} onChange={event=>setCurrentPassword(event.target.value)} className="min-h-11 w-full rounded-xl border border-white/15 bg-[#0E2319] px-3 text-sm text-white placeholder:text-white/30" placeholder="Enter current password"/></div>
          <div><label htmlFor="new-password" className="mb-1 block text-xs font-medium text-[#A3B899]">New password</label><input id="new-password" type={showPasswords?'text':'password'} autoComplete="new-password" minLength={12} required value={newPassword} onChange={event=>setNewPassword(event.target.value)} className="min-h-11 w-full rounded-xl border border-white/15 bg-[#0E2319] px-3 text-sm text-white placeholder:text-white/30" placeholder="At least 12 characters"/></div>
          <div><label htmlFor="confirm-password" className="mb-1 block text-xs font-medium text-[#A3B899]">Confirm new password</label><input id="confirm-password" type={showPasswords?'text':'password'} autoComplete="new-password" minLength={12} required value={confirmPassword} onChange={event=>setConfirmPassword(event.target.value)} className="min-h-11 w-full rounded-xl border border-white/15 bg-[#0E2319] px-3 text-sm text-white placeholder:text-white/30" placeholder="Enter it again"/></div>
          <button type="button" onClick={()=>setShowPasswords(value=>!value)} className="inline-flex items-center gap-2 text-xs font-medium text-[#A3B899]">{showPasswords ? <EyeOff className="h-4 w-4"/> : <Eye className="h-4 w-4"/>}{showPasswords ? 'Hide passwords' : 'Show passwords'}</button>
          <button type="submit" disabled={changingPassword || !currentPassword || !newPassword || !confirmPassword} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#34A853] px-4 text-sm font-bold text-[#092012] disabled:opacity-50">{changingPassword && <Loader2 className="h-4 w-4 animate-spin"/>}{changingPassword ? 'Updating password…' : 'Update password'}</button>
        </form>
        {passwordError && <p role="alert" className="mt-3 rounded-xl bg-red-500/10 p-3 text-xs text-red-200">{passwordError}</p>}
        {passwordNotice && <p role="status" className="mt-3 rounded-xl bg-[#78B887]/10 p-3 text-xs text-[#BDE6C2]">{passwordNotice}</p>}
      </PanelCard>
    </>}

    {panel === 'privacy' && <PanelCard>
      <ShieldCheck className="h-6 w-6 text-[#A8D9AE]"/><h2 className="mt-2 font-semibold">Your information and privacy</h2>
      <p className="mt-2 text-sm leading-6 text-[#C8D7CB]">Omulimi uses the account and farm information you provide to operate your account and deliver farm guidance, farm-specific intelligence and services you choose to use.</p>
      <div className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.035] p-3"><p className="text-xs text-[#A3B899]">Account and farm information consent</p><p className="mt-1 text-sm font-semibold">{profile?.privacy_consent_at ? 'Consent recorded' : 'No consent timestamp available'}</p><p className="mt-1 text-xs text-[#8EA594]">{formatDate(profile?.privacy_consent_at)}</p></div>
      <div className="mt-3 rounded-xl border border-white/[0.08] bg-white/[0.035] p-3"><p className="text-xs text-[#A3B899]">Proactive update permission</p><p className="mt-1 text-sm font-semibold">{profile?.proactive_contact_consent_at ? 'Permission currently recorded' : 'No active in-app permission recorded'}</p><p className="mt-1 text-xs text-[#8EA594]">{formatDate(profile?.proactive_contact_consent_at)}</p></div>
      <p className="mt-4 text-xs leading-5 text-[#8EA594]">You can switch off optional proactive updates in Communication. For a correction to your farmer record or a request about your stored information, contact your cooperative so the request can be handled through the verified account process.</p>
    </PanelCard>}

    {panel === 'support' && <PanelCard>
      <LifeBuoy className="h-6 w-6 text-[#A8D9AE]"/><h2 className="mt-2 font-semibold">How can we help?</h2><p className="mt-1 text-xs leading-5 text-[#A3B899]">For account and cooperative-record questions, start with your registered cooperative.</p>
      <div className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.035] p-3"><p className="text-xs text-[#A3B899]">Your registered cooperative</p><p className="mt-1 text-sm font-semibold">{profile?.cooperative_name}</p><p className="mt-1 text-xs text-[#8EA594]">Ask the cooperative administrator to help verify your farmer details or membership record.</p></div>
      <div className="mt-3 space-y-3 text-xs leading-5 text-[#A3B899]"><div><p className="font-semibold text-white">Can't connect WhatsApp?</p><p>Check that you are linking the WhatsApp number you control, then refresh the connection status after sending the one-time code.</p></div><div><p className="font-semibold text-white">Can't sign in?</p><p>Check your email address and connection. If you still cannot access your account, ask your cooperative for help with account verification.</p></div><div><p className="font-semibold text-white">Farm information looks wrong?</p><p>Open My Farm to review the selected farm. Contact your cooperative if your registered identity details need correction.</p></div></div>
    </PanelCard>}

    {error && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-xs text-red-200">{error}</p>}
  </section>;
}
