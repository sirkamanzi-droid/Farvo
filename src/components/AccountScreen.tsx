import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  User, Building2, BadgeCheck, Loader2, AlertCircle, LogOut,
  BellRing, Clock3, ShieldCheck, MessageCircle, CheckCircle2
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

type CommunicationPreferences = {
  proactive_contact_consent_at: string | null;
  preferred_channel: string;
  preferred_contact_time: string | null;
};

export default function AccountScreen() {
  const [profile, setProfile] = useState<FarmerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [preferenceError, setPreferenceError] = useState('');
  const [preferenceNotice, setPreferenceNotice] = useState('');
  const [preferredTime, setPreferredTime] = useState('08:00');
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [whatsappWaId, setWhatsappWaId] = useState<string | null>(null);
  const [whatsappCode, setWhatsappCode] = useState<string | null>(null);
  const [whatsappBusinessNumber, setWhatsappBusinessNumber] = useState<string | null>(null);
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [whatsappError, setWhatsappError] = useState('');
  const [whatsappNotice, setWhatsappNotice] = useState('');
  const [whatsappProactiveAvailable, setWhatsappProactiveAvailable] = useState(false);
  const [whatsappProactiveEnabled, setWhatsappProactiveEnabled] = useState(false);

  const updatesEnabled = useMemo(
    () => Boolean(profile?.proactive_contact_consent_at) && profile?.preferred_channel === 'in_app',
    [profile]
  );

  async function handleSignOut() {
    setSigningOut(true);
    setError('');
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError('Could not sign out. Try again.');
      setSigningOut(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadProfile() {
      setLoading(true);
      setError('');
      const { data, error: requestError } = await supabase.rpc('get_my_farmer_account');
      if (cancelled) return;
      if (requestError) {
        setError('Could not load your account. Try again.');
        setLoading(false);
        return;
      }
      const row = Array.isArray(data) ? data[0] : null;
      if (!row) {
        setError('No farmer profile found. Contact your cooperative.');
        setLoading(false);
        return;
      }
      const loaded = {
        ...row,
        cooperative_name: row.cooperative_name ?? row.name ?? 'Your cooperative',
      } as FarmerProfile;
      setProfile(loaded);
      setPreferredTime((loaded.preferred_contact_time || '08:00').slice(0, 5));
      setLoading(false);
    }
    void loadProfile();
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
      } catch { /* Account details remain usable when the channel is offline. */ }
    }
    void loadWhatsAppStatus();
    return () => { cancelled = true; };
  }, []);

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
      if (result.connected) { setWhatsappCode(null); }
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
      setWhatsappNotice(enabled
        ? 'WhatsApp farm alerts are enabled. Routine alerts are limited to one in seven days; urgent alerts require verified approval.'
        : 'WhatsApp farm alerts are disabled. You can still message Kato.');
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
        setWhatsappNotice('WhatsApp has been disconnected from this Omulimi account.');
      }
    } catch (err) {
      setWhatsappError(err instanceof Error ? err.message : 'WhatsApp could not be updated.');
    } finally { setWhatsappBusy(false); }
  }

  async function saveCommunicationPreferences(enabled: boolean) {
    setSavingPreferences(true);
    setPreferenceError('');
    setPreferenceNotice('');
    const { data, error: saveError } = await supabase.rpc(
      'update_my_farmer_communication_preferences',
      {
        p_enabled: enabled,
        p_preferred_contact_time: preferredTime ? preferredTime : null,
      }
    );

    if (saveError) {
      setPreferenceError(enabled
        ? 'Your update preference could not be enabled. Nothing has changed.'
        : 'We could not confirm that updates were switched off. Please try again.');
      setSavingPreferences(false);
      return;
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      setPreferenceError('We could not confirm the saved preference. Refresh your account and try again.');
      setSavingPreferences(false);
      return;
    }
    setProfile(current => current ? {
      ...current,
      proactive_contact_consent_at: row.proactive_contact_consent_at,
      preferred_channel: row.preferred_channel,
      preferred_contact_time: row.preferred_contact_time,
    } : current);
    setPreferenceNotice(enabled
      ? 'Farm updates are enabled. You can switch them off here at any time.'
      : 'Farm updates are off. No new proactive intelligence messages will be sent.');
    setSavingPreferences(false);
  }

  return (
    <section className="mx-auto w-full max-w-xl space-y-5">
      <div>
        <p className="text-sm font-medium text-leaf-700">Your details</p>
        <h1 className="mt-1 text-3xl font-bold text-soil-900">Account</h1>
      </div>

      {loading ? (
        <div className="flex items-center gap-3 rounded-2xl bg-[#faf7ef] p-5">
          <Loader2 className="h-5 w-5 animate-spin text-leaf-600" />
          <p className="text-sm text-soil-700">Loading…</p>
        </div>
      ) : error ? (
        <div className="flex items-start gap-3 rounded-2xl bg-red-50 p-5">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <p className="text-sm text-red-800">{error}</p>
        </div>
      ) : profile ? (
        <>
          <div className="divide-y divide-[#e4dac7] rounded-2xl bg-[#faf7ef] px-4">
            <div className="flex items-center gap-4 py-4">
              <User className="h-5 w-5 text-leaf-700" />
              <div><p className="text-xs text-soil-500">Name</p><p className="mt-1 font-semibold text-soil-900">{profile.full_name}</p></div>
            </div>
            <div className="flex items-center gap-4 py-4">
              <Building2 className="h-5 w-5 text-leaf-700" />
              <div><p className="text-xs text-soil-500">Cooperative</p><p className="mt-1 font-semibold text-soil-900">{profile.cooperative_name}</p></div>
            </div>
            <div className="flex items-center gap-4 py-4">
              <BadgeCheck className="h-5 w-5 text-leaf-700" />
              <div><p className="text-xs text-soil-500">Farmer ID</p><p className="mt-1 font-mono text-lg font-bold text-soil-900">{profile.farmer_code}</p></div>
            </div>
            <div className="flex items-center gap-4 py-4">
              <User className="h-5 w-5 text-leaf-700" />
              <div><p className="text-xs text-soil-500">Phone number</p><p className="mt-1 font-semibold text-soil-900">{profile.phone_number || 'Not provided'}</p></div>
            </div>
            <div className="flex items-center gap-4 py-4">
              <BadgeCheck className="h-5 w-5 text-leaf-700" />
              <div>
                <p className="text-xs text-soil-500">Language</p>
                <p className="mt-1 font-semibold text-soil-900">
                  {({ en: 'English', lg: 'Luganda', nyn: 'Runyankole', cgg: 'Rukiga', sw: 'Swahili', ach: 'Acholi', teo: 'Ateso', other: 'Other' } as Record<string, string>)[profile.preferred_language] || profile.preferred_language}
                </p>
              </div>
            </div>
          </div>

          <section className="rounded-2xl border border-[#e4dac7] bg-[#faf7ef] p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]">
                <MessageCircle className="h-5 w-5 text-[#285b40]" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold text-soil-900">Connect WhatsApp</h2>
                <p className="mt-1 text-sm leading-6 text-soil-600">
                  Link the WhatsApp number you use to this Omulimi account. Kato conversations will use your existing farm account.
                  Connecting does not switch on proactive updates; that permission is controlled separately below.
                </p>
              </div>
            </div>
            {whatsappConnected ? (
              <div className="mt-4 rounded-xl border border-[#cbd9c6] bg-[#e7eddf] p-3">
                <p className="text-sm font-semibold text-[#285b40]">WhatsApp connected</p>
                <p className="mt-1 text-xs text-[#47634d]">Linked number ending {whatsappWaId || '••••'}.</p>
                {whatsappProactiveAvailable ? (
                  <label className="mt-3 flex items-start gap-3 rounded-xl border border-[#d9cfbc] bg-white p-3 text-sm text-soil-700">
                    <input type="checkbox" className="mt-1 h-4 w-4 accent-[#285b40]" checked={whatsappProactiveEnabled} disabled={whatsappBusy} onChange={(event) => void setWhatsAppProactiveConsent(event.target.checked)} />
                    <span>
                      <strong className="block text-soil-900">Allow proactive WhatsApp farm alerts</strong>
                      <span className="mt-1 block text-xs leading-5 text-soil-600">Only verified, relevant information. Routine alerts are limited to one in seven days. You can turn this off here or send STOP at any time.</span>
                    </span>
                  </label>
                ) : (
                  <p className="mt-3 rounded-xl border border-[#e4dac7] bg-white p-3 text-xs leading-5 text-soil-600">Proactive WhatsApp alerts are not activated yet. They stay off until the official approved message template is configured.</p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={whatsappBusy} onClick={() => void refreshWhatsAppStatus()} className="min-h-10 rounded-xl border border-[#b7c9b2] bg-white px-3 text-sm font-semibold text-[#285b40] disabled:opacity-50">Refresh status</button>
                  <button type="button" disabled={whatsappBusy} onClick={() => void manageWhatsApp('disconnect')} className="min-h-10 rounded-xl border border-[#d9cfbc] bg-white px-3 text-sm font-semibold text-soil-700 disabled:opacity-50">{whatsappBusy ? 'Please wait…' : 'Disconnect'}</button>
                </div>
              </div>
            ) : (
              <div className="mt-4">
                <button type="button" disabled={whatsappBusy} onClick={() => void manageWhatsApp('create')} className="min-h-11 rounded-xl bg-[#174432] px-4 text-sm font-semibold text-white disabled:opacity-50">
                  {whatsappBusy ? 'Please wait…' : 'Connect WhatsApp'}
                </button>
                {whatsappCode && (
                  <div className="mt-3 rounded-xl border border-[#e4dac7] bg-white p-3">
                    <p className="text-xs font-medium text-soil-500">Your one-time linking code</p>
                    <p className="mt-1 font-mono text-2xl font-bold tracking-[0.2em] text-soil-900">{whatsappCode}</p>
                    <p className="mt-2 text-sm text-soil-700">Send <strong>LINK {whatsappCode}</strong> to the official Omulimi WhatsApp number: <strong>{whatsappBusinessNumber}</strong>.</p>
                    <p className="mt-1 text-xs text-soil-500">This code expires in 10 minutes and can only be used once.</p>
                    <button type="button" onClick={() => void refreshWhatsAppStatus()} className="mt-3 min-h-10 rounded-xl border border-[#d9cfbc] px-3 text-sm font-semibold text-soil-700">I sent it — refresh status</button>
                  </div>
                )}
              </div>
            )}
            {whatsappError && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{whatsappError}</p>}
            {whatsappNotice && <p role="status" className="mt-3 rounded-xl bg-[#e7eddf] p-3 text-sm text-[#285b40]">{whatsappNotice}</p>}
          </section>

          <section className="rounded-2xl border border-[#e4dac7] bg-[#faf7ef] p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]">
                <BellRing className="h-5 w-5 text-[#285b40]" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold text-soil-900">Farm updates</h2>
                <p className="mt-1 text-sm leading-6 text-soil-600">
                  Optional updates about verified information that may affect your farm.
                  Routine proactive updates are limited to one in seven days. Verified urgent
                  alerts may be sent separately when necessary.
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[#e4dac7] bg-white/70 p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-soil-900">{updatesEnabled ? 'Farm updates are on' : 'Farm updates are off'}</p>
                <p className="mt-0.5 text-xs text-soil-500">
                  {updatesEnabled ? 'You have allowed proactive in-app updates.' : 'Nothing proactive is sent unless you turn this on.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={updatesEnabled}
                aria-label="Allow proactive farm updates"
                disabled={savingPreferences}
                onClick={() => void saveCommunicationPreferences(!updatesEnabled)}
                className={`relative h-8 w-14 shrink-0 rounded-full transition disabled:opacity-60 ${updatesEnabled ? 'bg-[#285b40]' : 'bg-[#c9c5ba]'}`}
              >
                <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow-sm transition-all ${updatesEnabled ? 'left-7' : 'left-1'}`} />
              </button>
            </div>

            <div className="mt-4 rounded-xl bg-[#f1ebdc] p-3">
              <div className="flex items-center gap-2">
                <MessageCircle className="h-4 w-4 text-[#285b40]" />
                <p className="text-sm font-semibold text-soil-900">Delivery channel</p>
              </div>
              <p className="mt-1 text-sm text-soil-700">Inside Omulimi · {updatesEnabled ? 'Selected' : 'Available when you enable updates'}</p>
              <p className="mt-1 text-xs text-soil-500">WhatsApp and SMS are not connected yet, so they cannot be selected.</p>
            </div>

            <div className="mt-4">
              <label htmlFor="preferred-contact-time" className="flex items-center gap-2 text-sm font-semibold text-soil-900">
                <Clock3 className="h-4 w-4 text-[#285b40]" /> Preferred time
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  id="preferred-contact-time"
                  type="time"
                  value={preferredTime}
                  onChange={event => setPreferredTime(event.target.value)}
                  className="min-h-11 rounded-xl border border-[#d9cfbc] bg-white px-3 text-sm text-soil-900"
                />
                <button
                  type="button"
                  disabled={savingPreferences || preferredTime === (profile.preferred_contact_time || '').slice(0, 5)}
                  onClick={() => void saveCommunicationPreferences(updatesEnabled)}
                  className="min-h-11 rounded-xl bg-[#174432] px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {savingPreferences ? 'Saving…' : 'Save time'}
                </button>
              </div>
              <p className="mt-2 text-xs leading-5 text-soil-500">
                Saved as your preference for future scheduled channels. In-app inbox alerts are not delayed until this time.
              </p>
            </div>

            {preferenceError && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{preferenceError}</p>}
            {preferenceNotice && (
              <p role="status" className="mt-3 flex items-start gap-2 rounded-xl bg-[#e7eddf] p-3 text-sm text-[#285b40]">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{preferenceNotice}
              </p>
            )}
            <div className="mt-4 flex items-start gap-2 border-t border-[#e4dac7] pt-3 text-xs leading-5 text-soil-500">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#285b40]" />
              <p>You can withdraw consent at any time using this switch. Turning updates off immediately blocks future proactive deliveries.</p>
            </div>
          </section>
        </>
      ) : null}

      <button
        type="button"
        onClick={() => void handleSignOut()}
        disabled={signingOut}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#faf7ef] px-4 py-3 font-medium text-soil-700 transition hover:bg-[#efe7d8] disabled:opacity-60"
      >
        {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
    </section>
  );
}
