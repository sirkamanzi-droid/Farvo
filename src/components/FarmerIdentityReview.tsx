import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Loader2, Sprout, ShieldCheck, ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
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

type CooperativeMembershipHistoryEntry = {
  cooperative_name: string;
  status: 'active' | 'ended';
  joined_at: string;
  ended_at: string | null;
  change_reason: string | null;
};

type Props = { onComplete: () => void | Promise<void> };

const LANGUAGES = [
  ['en', 'English'], ['lg', 'Luganda'], ['nyn', 'Runyakitara'],
  ['cgg', 'Rukiga'], ['sw', 'Swahili'], ['ach', 'Luo / Acholi'],
  ['teo', 'Ateso'], ['other', 'Other'],
] as const;

const STEPS = [
  { title: 'Your details', description: 'Check the details Omulimi uses to recognise you.' },
  { title: 'How to reach you', description: 'Choose whether and how you want farming updates.' },
  { title: 'Confirm your identity', description: 'Review your cooperative link and confirm to continue.' },
];

const fieldClass = 'w-full rounded-xl border border-[#d9d1c1] bg-white px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-[#789477]';

export default function FarmerIdentityReview({ onComplete }: Props) {
  const [profile, setProfile] = useState<FarmerIdentity | null>(null);
  const [membershipHistory, setMembershipHistory] = useState<CooperativeMembershipHistoryEntry[]>([]);
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [language, setLanguage] = useState('en');
  const [channel, setChannel] = useState('in_app');
  const [contactTime, setContactTime] = useState('');
  const [decisionStyle, setDecisionStyle] = useState('unknown');
  const [proactiveConsent, setProactiveConsent] = useState(false);
  const [confirmAccuracy, setConfirmAccuracy] = useState(false);
  const [stage, setStage] = useState(0);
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
      const { data: historyData, error: historyError } = await supabase.rpc('get_my_cooperative_membership_history');
      if (historyError) {
        console.warn('Could not load cooperative membership history:', historyError);
        setMembershipHistory([]);
      } else {
        setMembershipHistory((Array.isArray(historyData) ? historyData : []) as CooperativeMembershipHistoryEntry[]);
      }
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

  const continueStage = () => {
    setError('');
    if (stage === 0) {
      if (!fullName.trim()) {
        setError('Enter your full name before continuing.');
        return;
      }
      if (phoneNumber.trim() && !/^[+][1-9][0-9]{7,14}$/.test(phoneNumber.trim())) {
        setError('Use international phone format, for example +2567XXXXXXXX.');
        return;
      }
    }
    if (stage === 1 && channel === 'whatsapp' &&
      (!phoneNumber.trim() || !/^[+][1-9][0-9]{7,14}$/.test(phoneNumber.trim()) || !proactiveConsent)) {
      setError('WhatsApp updates need a valid international phone number and your permission.');
      return;
    }
    setStage(current => Math.min(STEPS.length - 1, current + 1));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (!confirmAccuracy) {
      setError('Please confirm that you have reviewed these details.');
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
      await onComplete();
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
    return <div className="min-h-screen flex items-center justify-center bg-[#f1ebdc] px-5"><div className="w-full max-w-md rounded-3xl border border-[#e6dcc8] bg-[#faf7ef] p-6 text-center"><Sprout className="mx-auto h-8 w-8 text-[#285b40]"/><h1 className="mt-3 text-xl font-semibold text-[#1d2d27]">Your farmer identity</h1><p role="alert" className="mt-2 text-sm text-[#66746b]">{error}</p><button type="button" onClick={() => void loadIdentity()} className="mt-5 w-full rounded-xl bg-[#174432] px-4 py-3 text-sm font-semibold text-white">Try again</button></div></div>;
  }

  return (
    <div className="min-h-screen bg-[#f1ebdc] px-4 py-8">
      <div className="mx-auto w-full max-w-xl rounded-3xl border border-[#e6dcc8] bg-[#faf7ef] p-5 shadow-sm sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e4eadc]"><ShieldCheck className="h-6 w-6 text-[#285b40]"/></div>
          <div><p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Omulimi · Farmer identity</p><h1 className="text-xl font-semibold text-[#1d2d27]">Let's confirm your details</h1></div>
        </div>
        <p className="mt-4 text-sm leading-6 text-[#52645a]">We have improved how Omulimi organises each cooperative farmer's information. Review your details in three short steps. You can correct anything that has changed, then check the farm information Omulimi already has saved.</p>

        <div className="mt-6" aria-label={'Step ' + (stage + 1) + ' of ' + STEPS.length}>
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#56715f]"><span>STEP {stage + 1} OF {STEPS.length}</span><span>{STEPS[stage].title}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#e5e8dc]"><div className="h-full rounded-full bg-[#285b40] transition-all" style={{ width: (((stage + 1) / STEPS.length) * 100) + '%' }}/></div>
          <p className="mt-2 text-xs text-[#718074]">{STEPS[stage].description}</p>
        </div>

        <form onSubmit={submit} className="mt-5 space-y-4">
          {stage === 0 && <>
            <div><label htmlFor="review-name" className="mb-1 block text-sm font-medium text-[#405148]">Full name</label><input id="review-name" required maxLength={120} value={fullName} onChange={event => setFullName(event.target.value)} className={fieldClass}/></div>
            <div><label htmlFor="review-phone" className="mb-1 block text-sm font-medium text-[#405148]">Phone number (optional)</label><input id="review-phone" type="tel" pattern="^[+][1-9][0-9]{7,14}$" title="Use international format, for example +2567XXXXXXXX" value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} placeholder="+2567XXXXXXXX" className={fieldClass}/><p className="mt-1 text-xs text-[#718074]">Only needed for WhatsApp updates or when you want Omulimi to contact you by phone.</p></div>
            <div><label htmlFor="review-language" className="mb-1 block text-sm font-medium text-[#405148]">Preferred language</label><select id="review-language" value={language} onChange={event => setLanguage(event.target.value)} className={fieldClass}>{LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
            <div><label htmlFor="review-decision" className="mb-1 block text-sm font-medium text-[#405148]">How are farming decisions made?</label><select id="review-decision" value={decisionStyle} onChange={event => setDecisionStyle(event.target.value)} className={fieldClass}><option value="unknown">Not sure / skip</option><option value="alone">I decide alone</option><option value="with_someone">I decide with someone</option></select><p className="mt-1 text-xs text-[#718074]">This helps Kato explain advice in a way that fits how decisions are made on your farm.</p></div>
          </>}

          {stage === 1 && <>
            <div><label htmlFor="review-channel" className="mb-1 block text-sm font-medium text-[#405148]">How should Omulimi contact you?</label><select id="review-channel" value={channel} onChange={event => {setChannel(event.target.value);if(event.target.value === 'none')setProactiveConsent(false);}} className={fieldClass}><option value="in_app">Inside Omulimi</option><option value="whatsapp">WhatsApp</option><option value="none">I will come to Kato myself</option></select></div>
            <div><label htmlFor="review-time" className="mb-1 block text-sm font-medium text-[#405148]">Best time for updates (optional)</label><select id="review-time" value={contactTime} onChange={event => setContactTime(event.target.value)} className={fieldClass}><option value="">Not sure / skip</option><option value="08:00">Morning</option><option value="12:00">Midday</option><option value="18:00">Evening</option></select></div>
            <label className={'flex items-start gap-3 rounded-xl bg-[#f0eee4] p-3 text-sm leading-5 text-[#405148] ' + (channel === 'none' ? 'opacity-60' : '')}><input type="checkbox" checked={proactiveConsent} disabled={channel === 'none'} onChange={event => setProactiveConsent(event.target.checked)} className="mt-1 h-4 w-4 accent-[#285b40]"/><span>I agree to receive proactive farming updates through my selected channel. This is optional unless I choose WhatsApp.</span></label>
            {channel === 'whatsapp' && <p className="rounded-xl border border-[#ead7a8] bg-[#fff6df] p-3 text-xs leading-5 text-[#735523]">WhatsApp requires a valid phone number and your permission. You can choose in-app updates instead.</p>}
          </>}

          {stage === 2 && <>
            <div className="rounded-2xl border border-[#d8e2d0] bg-white p-4">
              <div className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-[#285b40]"/><p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Cooperative membership</p></div>
              <p className="mt-2 text-sm font-semibold text-[#1d2d27]">{profile.cooperative_name}</p>
              <p className="mt-1 text-xs text-[#66746b]">Farmer code: <span className="font-semibold text-[#285b40]">{profile.farmer_code}</span></p>
              <p className="mt-3 text-xs leading-5 text-[#66746b]">Your cooperative link and farmer code are protected and will not change during this review.</p>
            </div>
            {membershipHistory.length > 0 && <div className="rounded-2xl border border-[#e6dcc8] bg-white p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Cooperative membership history</p>
              <div className="mt-3 space-y-3">
                {membershipHistory.map((membership, index) => <div key={membership.cooperative_name + membership.joined_at + index} className="flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-[#1d2d27]">{membership.cooperative_name}</p>
                    <p className="mt-0.5 text-xs text-[#718074]">Joined {new Date(membership.joined_at).toLocaleDateString()}</p>
                    {membership.ended_at && <p className="text-xs text-[#718074]">Ended {new Date(membership.ended_at).toLocaleDateString()}</p>}
                  </div>
                  <span className={'shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold ' + (membership.status === 'active' ? 'bg-[#e7eddf] text-[#285b40]' : 'bg-[#f0eee4] text-[#66746b]')}>{membership.status === 'active' ? 'Current' : 'Previous'}</span>
                </div>)}
              </div>
            </div>}
            <div className="rounded-2xl border border-[#e6dcc8] bg-[#f5f1e7] p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">What stays as it is</p>
              <p className="mt-2 text-sm leading-6 text-[#52645a]">Your existing plots, soil assessments, disease scans, care plans and Kato conversations remain in place. After confirming, Omulimi opens your saved farm details with the location, crops, land answers and livestock prefilled so you can review or correct them separately.</p>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-[#d8e2d0] bg-white p-3 text-sm leading-5 text-[#405148]"><input type="checkbox" required checked={confirmAccuracy} onChange={event => setConfirmAccuracy(event.target.checked)} className="mt-1 h-4 w-4 accent-[#285b40]"/><span>I have reviewed these details and confirm they are accurate. I agree that Omulimi may use my account and farm information to provide farm guidance.</span></label>
          </>}

          {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <div className="flex gap-3 pt-1">
            {stage > 0 && <button type="button" disabled={saving} onClick={() => {setError('');setStage(current => current - 1);}} className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-[#d9d1c1] bg-white px-4 py-3 text-sm font-semibold text-[#405148] disabled:opacity-60"><ArrowLeft className="h-4 w-4"/>Back</button>}
            {stage < 2
              ? <button type="button" onClick={continueStage} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#174432] px-4 py-3 text-sm font-semibold text-white">Continue<ArrowRight className="h-4 w-4"/></button>
              : <button type="submit" disabled={saving || !confirmAccuracy} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#174432] px-4 py-3.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? <><Loader2 className="h-4 w-4 animate-spin"/>Saving confirmation…</> : 'Confirm & review my farm'}</button>}
          </div>
        </form>
      </div>
    </div>
  );
}
