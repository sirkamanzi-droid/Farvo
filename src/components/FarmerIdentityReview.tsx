import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2, Sprout, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';

type FarmerIdentity = {
  full_name: string;
  cooperative_name: string;
  farmer_code: string;
  phone_number: string | null;
  preferred_language: string;
  preferred_channel: string;
  preferred_contact_time: string | null;
  decision_style: string | null;
  proactive_contact_consent: boolean;
  identity_version: number;
  identity_confirmed_at: string | null;
};

type Props = {
  onComplete: () => void;
};

const LANGUAGES = [
  ['en', 'English'], ['lg', 'Luganda'], ['nyn', 'Runyakitara'],
  ['cgg', 'Rukiga'], ['sw', 'Swahili'], ['ach', 'Luo / Acholi'],
  ['teo', 'Ateso'], ['other', 'Other'],
];

export default function FarmerIdentityReview({ onComplete }: Props) {
  const [profile, setProfile] = useState<FarmerIdentity | null>(null);
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [language, setLanguage] = useState('en');
  const [channel, setChannel] = useState('in_app');
  const [contactTime, setContactTime] = useState('');
  const [decisionStyle, setDecisionStyle] = useState('unknown');
  const [proactiveConsent, setProactiveConsent] = useState(false);
  const [confirmAccuracy, setConfirmAccuracy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadIdentity = async () => {
    setLoading(true);
    setError('');
    try {
      const { data, error: loadError } = await supabase.rpc('get_my_farmer_identity');
      if (loadError) throw loadError;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new Error('Your cooperative farmer profile could not be found.');
      const identity = row as FarmerIdentity;
      setProfile(identity);
      setFullName(identity.full_name || '');
      setPhoneNumber(identity.phone_number || '');
      setLanguage(identity.preferred_language || 'en');
      setChannel(identity.preferred_channel || 'in_app');
      setContactTime(identity.preferred_contact_time?.slice(0, 5) || '');
      setDecisionStyle(identity.decision_style || 'unknown');
      setProactiveConsent(Boolean(identity.proactive_contact_consent));
    } catch (err) {
      console.error('Could not load farmer identity for review:', err);
      setError('We could not load your saved farmer details. Your farm records have not been changed. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadIdentity(); }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (!confirmAccuracy) {
      setError('Please confirm that you have reviewed these details.');
      return;
    }
    if (channel === 'whatsapp' && (!phoneNumber.trim() || !proactiveConsent)) {
      setError('WhatsApp updates need a phone number and your permission.');
      return;
    }
    setSaving(true);
    try {
      const { error: saveError } = await supabase.rpc('confirm_my_farmer_identity', {
        p_full_name: fullName.trim(),
        p_phone_number: phoneNumber.trim() || null,
        p_preferred_language: language,
        p_preferred_channel: channel,
        p_preferred_contact_time: contactTime || null,
        p_decision_style: decisionStyle,
        p_proactive_contact_consent: channel === 'none' ? false : proactiveConsent,
      });
      if (saveError) throw saveError;
      onComplete();
    } catch (err) {
      console.error('Could not confirm farmer identity:', err);
      setError('Your confirmation could not be saved. Your existing farm records remain untouched. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-[#f1ebdc] px-6"><div className="text-center"><Loader2 className="mx-auto h-7 w-7 animate-spin text-[#285b40]"/><p className="mt-3 text-sm text-[#52645a]">Loading your farmer identity…</p></div></div>;
  }

  if (!profile) {
    return <div className="min-h-screen flex items-center justify-center bg-[#f1ebdc] px-5"><div className="w-full max-w-md rounded-3xl border border-[#e6dcc8] bg-[#faf7ef] p-6 text-center"><Sprout className="mx-auto h-8 w-8 text-[#285b40]"/><h1 className="mt-3 text-xl font-semibold text-[#1d2d27]">Your farmer identity</h1><p className="mt-2 text-sm text-[#66746b]">{error}</p><button type="button" onClick={() => void loadIdentity()} className="mt-5 w-full rounded-xl bg-[#174432] px-4 py-3 text-sm font-semibold text-white">Try again</button></div></div>;
  }

  return (
    <div className="min-h-screen bg-[#f1ebdc] px-4 py-8">
      <div className="mx-auto w-full max-w-xl rounded-3xl border border-[#e6dcc8] bg-[#faf7ef] p-5 shadow-sm sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e4eadc]"><ShieldCheck className="h-6 w-6 text-[#285b40]"/></div>
          <div><p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Omulimi · Farmer identity</p><h1 className="text-xl font-semibold text-[#1d2d27]">Review your details</h1></div>
        </div>
        <p className="mt-4 text-sm leading-6 text-[#52645a]">We have updated how Omulimi keeps each farmer's information organised. Please check your details and confirm what is current before continuing.</p>
        <div className="mt-4 rounded-2xl border border-[#d8e2d0] bg-white p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Your cooperative membership</p>
          <p className="mt-2 text-sm font-semibold text-[#1d2d27]">{profile.cooperative_name}</p>
          <p className="mt-1 text-xs text-[#66746b]">Farmer code: <span className="font-semibold text-[#285b40]">{profile.farmer_code}</span></p>
          <p className="mt-3 text-xs leading-5 text-[#66746b]">Your cooperative link and farmer code stay the same. This review does not delete or replace your farms, plots, crop records, disease scans, care plans or Kato conversations.</p>
        </div>

        <form onSubmit={submit} className="mt-5 space-y-4">
          <div><label htmlFor="review-name" className="mb-1 block text-sm font-medium text-[#405148]">Full name</label><input id="review-name" required maxLength={120} value={fullName} onChange={event => setFullName(event.target.value)} className="w-full rounded-xl border border-[#d9d1c1] bg-white px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-[#789477]"/></div>
          <div><label htmlFor="review-phone" className="mb-1 block text-sm font-medium text-[#405148]">Phone number (optional)</label><input id="review-phone" type="tel" pattern="^[+][1-9][0-9]{7,14}$" title="Use international format, for example +2567XXXXXXXX" value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} placeholder="+2567XXXXXXXX" className="w-full rounded-xl border border-[#d9d1c1] bg-white px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-[#789477]"/></div>
          <div><label htmlFor="review-language" className="mb-1 block text-sm font-medium text-[#405148]">Preferred language</label><select id="review-language" value={language} onChange={event => setLanguage(event.target.value)} className="w-full rounded-xl border border-[#d9d1c1] bg-white px-3 py-3 text-sm">{LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
          <div><label htmlFor="review-decision" className="mb-1 block text-sm font-medium text-[#405148]">How are farming decisions made?</label><select id="review-decision" value={decisionStyle} onChange={event => setDecisionStyle(event.target.value)} className="w-full rounded-xl border border-[#d9d1c1] bg-white px-3 py-3 text-sm"><option value="unknown">Not sure / skip</option><option value="alone">I decide alone</option><option value="with_someone">I decide with someone</option></select></div>
          <div><label htmlFor="review-channel" className="mb-1 block text-sm font-medium text-[#405148]">How should Omulimi contact you?</label><select id="review-channel" value={channel} onChange={event => {setChannel(event.target.value);if(event.target.value === 'none')setProactiveConsent(false);}} className="w-full rounded-xl border border-[#d9d1c1] bg-white px-3 py-3 text-sm"><option value="in_app">Inside Omulimi</option><option value="whatsapp">WhatsApp</option><option value="none">I will come to Kato myself</option></select></div>
          <div><label htmlFor="review-time" className="mb-1 block text-sm font-medium text-[#405148]">Best time for updates (optional)</label><select id="review-time" value={contactTime} onChange={event => setContactTime(event.target.value)} className="w-full rounded-xl border border-[#d9d1c1] bg-white px-3 py-3 text-sm"><option value="">Not sure / skip</option><option value="08:00">Morning</option><option value="12:00">Midday</option><option value="18:00">Evening</option></select></div>

          <label className="flex items-start gap-3 rounded-xl bg-[#f0eee4] p-3 text-sm leading-5 text-[#405148]"><input type="checkbox" checked={proactiveConsent} disabled={channel === 'none'} onChange={event => setProactiveConsent(event.target.checked)} className="mt-1 h-4 w-4 accent-[#285b40]"/><span>I agree to receive proactive farming updates through my selected channel. This is optional unless I choose WhatsApp.</span></label>
          <label className="flex items-start gap-3 rounded-xl border border-[#d8e2d0] bg-white p-3 text-sm leading-5 text-[#405148]"><input type="checkbox" required checked={confirmAccuracy} onChange={event => setConfirmAccuracy(event.target.checked)} className="mt-1 h-4 w-4 accent-[#285b40]"/><span>I have reviewed these details and confirm they are accurate. I agree that Omulimi may use my account and farm information to provide farm guidance.</span></label>

          {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <button type="submit" disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#174432] px-4 py-3.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? <><Loader2 className="h-4 w-4 animate-spin"/>Saving confirmation…</> : 'Confirm my farmer identity'}</button>
        </form>
      </div>
    </div>
  );
}
