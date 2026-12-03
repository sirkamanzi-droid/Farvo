import { useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Activity, ArrowLeft, Building2, CheckCircle2, ClipboardList, Loader2, LogOut, Megaphone, RefreshCw, ShieldCheck, Sprout, Users, CircleAlert } from 'lucide-react';
import { supabase } from '../lib/supabase';
import WatchdogConsole from './WatchdogConsole';

type SupportRequest = { id: string; farmer: string; farmerCode: string | null; farm: string; district: string | null; subcounty: string | null; crop: string | null; title: string; occurredAt: string; status: 'open' | 'investigating' | 'guidance_sent' | 'resolved'; updatedAt: string | null; note: string };
type GuidanceFeedback = { id: string; farmer: string; farmerCode: string | null; farm: string; district: string | null; crop: string; issue: string; outcome: 'improved' | 'unchanged' | 'worsened' | 'unsure'; occurredAt: string };
type GuidanceQualitySignal = { crop: string; issue: string; distinctFarmers: number; carePlansReviewed: number; usableReports: number; improved: number; unchanged: number; worsened: number; unsure: number; positiveRate: number | null; concernRate: number | null; evidenceLevel: 'insufficient' | 'early_signal' | 'review_recommended'; interpretation: string };
type MonitoringSignal = { id: string; farmId: string; farm: string; district: string | null; subcounty: string | null; category: 'data_gap' | 'stale_evidence' | 'follow_up'; severity: 'attention' | 'watch' | 'info'; title: string; detail: string; action: string; resolutionStatus?: 'open' | 'resolved'; resolutionNote?: string; resolvedAt?: string | null };
type MonitoringData = { generatedAt: string; counts: { farmsReviewed: number; signals: number; dataGaps: number; staleEvidence: number; followUps: number; farmsNeedingAttention: number }; signals: MonitoringSignal[]; truncated: boolean };
type View = 'overview' | 'farmers' | 'cooperatives' | 'settings' | 'activity' | 'support' | 'feedback' | 'monitoring' | 'watchdog';
type Farmer = { id: string; full_name: string; farmer_code: string; cooperativeName?: string; created_at: string };
type Cooperative = { id: string; name: string; is_active: boolean; farmerCount: number; created_at: string };
type Audit = { id: number; action: string; target_type: string; target_id: string | null; created_at: string };
const nav: { id: View; label: string; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Overview', icon: Activity }, { id: 'farmers', label: 'Farmers', icon: Users },
  { id: 'cooperatives', label: 'Cooperatives', icon: Building2 }, { id: 'settings', label: 'App settings', icon: Megaphone },
  { id: 'activity', label: 'Audit trail', icon: ClipboardList }, { id: 'support', label: 'Farmer support', icon: CircleAlert }, { id: 'feedback', label: 'Guidance outcomes', icon: CheckCircle2 }, { id: 'monitoring', label: 'Intelligence monitoring', icon: ShieldCheck }, { id: 'watchdog', label: 'Agricultural intelligence', icon: ShieldCheck },
];
const date = (value: string) => new Date(value).toLocaleDateString('en-UG', { day: 'numeric', month: 'short', year: 'numeric' });

export default function CommandCentre({ session }: { session: Session | null }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(false);
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [view, setView] = useState<View>('overview'); const [refresh, setRefresh] = useState(0);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [farmers, setFarmers] = useState<Farmer[]>([]); const [recent, setRecent] = useState<Farmer[]>([]);
  const [coops, setCoops] = useState<Cooperative[]>([]); const [activity, setActivity] = useState<Audit[]>([]); const [supportRequests, setSupportRequests] = useState<SupportRequest[]>([]); const [supportNotes, setSupportNotes] = useState<Record<string, string>>({}); const [guidanceFeedback, setGuidanceFeedback] = useState<GuidanceFeedback[]>([]); const [qualitySignals, setQualitySignals] = useState<GuidanceQualitySignal[]>([]);
  const [announcement, setAnnouncement] = useState(''); const [draft, setDraft] = useState(''); const [monitoring, setMonitoring] = useState<MonitoringData | null>(null); const [monitoringNotes, setMonitoringNotes] = useState<Record<string, string>>({});
  const [mfaMode, setMfaMode] = useState<'checking' | 'enroll' | 'challenge' | 'verified' | 'error'>('checking');
  const [mfaFactorId, setMfaFactorId] = useState('');
  const [mfaChallengeId, setMfaChallengeId] = useState('');
  const [mfaQrCode, setMfaQrCode] = useState('');
  const [mfaSecret, setMfaSecret] = useState('');
  const [mfaCode, setMfaCode] = useState('');

  useEffect(() => {
    if (!session?.access_token) { setMfaMode('checking'); return; }
    let cancelled = false;
    const prepareMfa = async () => {
      setMfaMode('checking'); setError('');
      try {
        const assurance = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assurance.error) throw assurance.error;
        if (assurance.data.currentLevel === 'aal2') { if (!cancelled) setMfaMode('verified'); return; }
        const listed = await supabase.auth.mfa.listFactors();
        if (listed.error) throw listed.error;
        const verified = listed.data.totp.find(factor => factor.status === 'verified');
        let factorId = verified?.id || '';
        if (!verified) {
          const enrolled = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Omulimi Command Centre' });
          if (enrolled.error) throw enrolled.error;
          factorId = enrolled.data.id;
          if (!cancelled) {
            setMfaQrCode(enrolled.data.totp.qr_code);
            setMfaSecret(enrolled.data.totp.secret);
          }
        }
        const challenge = await supabase.auth.mfa.challenge({ factorId });
        if (challenge.error) throw challenge.error;
        if (!cancelled) {
          setMfaFactorId(factorId);
          setMfaChallengeId(challenge.data.id);
          setMfaMode(verified ? 'challenge' : 'enroll');
        }
      } catch (e) {
        if (!cancelled) { setMfaMode('error'); setError(e instanceof Error ? e.message : 'Could not prepare administrator verification.'); }
      }
    };
    void prepareMfa();
    return () => { cancelled = true; };
  }, [session?.access_token]);

  const verifyMfa = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!mfaFactorId || !mfaChallengeId || !/^\d{6,8}$/.test(mfaCode.trim())) {
      setError('Enter the current code from your authenticator app.'); return;
    }
    setBusy(true); setError('');
    try {
      const verified = await supabase.auth.mfa.verify({ factorId: mfaFactorId, challengeId: mfaChallengeId, code: mfaCode.trim() });
      if (verified.error) throw verified.error;
      const assurance = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (assurance.error || assurance.data.currentLevel !== 'aal2') throw new Error('The second verification step did not complete. Try again.');
      setMfaMode('verified'); setMfaCode(''); setRefresh(value => value + 1);
    } catch (e) { setError(e instanceof Error ? e.message : 'Authenticator verification failed.'); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (!session?.access_token || mfaMode !== 'verified' || view === 'watchdog') return;
    let cancelled = false;
    (async () => {
      setLoading(true); setError(''); setNotice('');
      try {
        const response = await fetch('/api/command?view=' + view, { headers: { Authorization: 'Bearer ' + session.access_token }, cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to load this section.');
        if (cancelled) return;
        if (view === 'overview') { setCounts(data.counts); setRecent(data.recentFarmers || []); }
        if (view === 'farmers') setFarmers(data.farmers || []);
        if (view === 'cooperatives') setCoops(data.cooperatives || []);
        if (view === 'settings') { setAnnouncement(data.settings?.announcement || ''); setDraft(data.settings?.announcement || ''); }
        if (view === 'activity') setActivity(data.activity || []);
        if (view === 'support') setSupportRequests(data.requests || []);
        if (view === 'feedback') { setGuidanceFeedback(data.feedback || []); setQualitySignals(data.qualitySignals || []); }
        if (view === 'monitoring') setMonitoring(data);
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : 'Unable to load this section.'); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [session?.access_token, mfaMode, view, refresh]);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError('');
    const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (authError) setError('Sign-in failed. Check your details and try again.');
    else setPassword('');
  };
  const signOut = async () => { await supabase.auth.signOut(); };
  const publish = async () => {
    if (!session) return; setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/command', { method: 'PATCH', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update-announcement', announcement: draft }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Could not publish announcement.');
      setAnnouncement(data.announcement); setDraft(data.announcement); setNotice('Announcement published in the farmer app.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not publish announcement.'); }
    finally { setBusy(false); }
  };
  const updateSupportRequest = async (request: SupportRequest, status: SupportRequest['status']) => {
    if (!session || status === 'open') return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/command', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update-farm-support', requestId: request.id, status, note: supportNotes[request.id] || '' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update the support request.');
      setSupportRequests(items => items.map(item => item.id === request.id ? { ...item, status, updatedAt: data.updatedAt, note: supportNotes[request.id] || '' } : item));
      setNotice('Support request updated.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update the support request.'); }
    finally { setBusy(false); }
  };
  const updateMonitoringSignal = async (signal: MonitoringSignal, status: 'open' | 'resolved') => {
    if (!session) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/command', {
        method: 'PATCH',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update-monitoring-signal', signalId: signal.id, status, note: monitoringNotes[signal.id] || signal.resolutionNote || '' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update this monitoring item.');
      setMonitoring(current => current ? {
        ...current,
        signals: current.signals.map(item => item.id === signal.id
          ? { ...item, resolutionStatus: status, resolutionNote: data.note, resolvedAt: status === 'resolved' ? data.updatedAt : null }
          : item),
      } : current);
      setNotice(status === 'resolved' ? 'Monitoring item marked resolved.' : 'Monitoring item reopened.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update this monitoring item.'); }
    finally { setBusy(false); }
  };
  const toggleCoop = async (coop: Cooperative) => {
    if (!session || !window.confirm((coop.is_active ? 'Deactivate ' : 'Activate ') + coop.name + '?')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/command', { method: 'PATCH', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set-cooperative-status', cooperativeId: coop.id, isActive: !coop.is_active }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Could not update cooperative.');
      setCoops(items => items.map(item => item.id === coop.id ? { ...item, is_active: !coop.is_active } : item));
      setNotice(coop.name + ' is now ' + (!coop.is_active ? 'active.' : 'inactive.'));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update cooperative.'); }
    finally { setBusy(false); }
  };

  if (session && mfaMode !== 'verified') return <div className="min-h-screen bg-[#172b22] flex items-center justify-center p-4"><section className="w-full max-w-md rounded-3xl bg-[#f8f4eb] p-7 shadow-2xl">
    <div className="mb-6 flex items-center gap-3"><div className="rounded-2xl bg-[#174432] p-3 text-white"><ShieldCheck className="h-7 w-7"/></div><div><p className="text-xs font-bold tracking-[.2em] text-[#a94d2e]">OMULIMI</p><h1 className="text-2xl font-bold">Secure administrator check</h1></div></div>
    {mfaMode === 'checking' && <div className="py-8 text-center"><Loader2 className="mx-auto h-7 w-7 animate-spin text-[#285b40]"/><p className="mt-3 text-sm text-[#52645a]">Preparing two-step verification…</p></div>}
    {mfaMode === 'enroll' && <><h2 className="font-bold">Set up your authenticator</h2><p className="mt-1 text-sm text-[#52645a]">Scan this QR code with an authenticator app. Keep the setup secret private.</p>{mfaQrCode && <img src={mfaQrCode} alt="Authenticator setup QR code" className="mx-auto my-4 h-48 w-48 rounded-xl border border-[#ded5c3] bg-white p-2"/>}<p className="break-all rounded-xl bg-white p-3 text-xs font-mono">{mfaSecret}</p><p className="mt-3 text-xs text-[#52645a]">Enter the current six-digit code shown by your authenticator to finish setup.</p></>}
    {mfaMode === 'challenge' && <><h2 className="font-bold">Verify it’s you</h2><p className="mt-1 text-sm text-[#52645a]">Enter the current code from your enrolled authenticator app.</p></>}
    {mfaMode === 'error' && <p className="text-sm text-[#52645a]">Two-step verification could not be prepared. Sign out and try again. If it continues, check the Supabase Auth MFA settings.</p>}
    {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {(mfaMode === 'enroll' || mfaMode === 'challenge') && <form onSubmit={verifyMfa} className="mt-4 space-y-3"><input required inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={mfaCode} onChange={e => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="Authenticator code" className="w-full rounded-xl border border-[#ded5c3] bg-white px-4 py-3 text-center text-lg tracking-[.3em]"/><button disabled={busy} className="w-full rounded-xl bg-[#174432] py-3 font-bold text-white disabled:opacity-60">{busy ? 'Verifying…' : 'Verify and open Command Centre'}</button></form>}
    <button onClick={signOut} className="mt-5 flex w-full items-center justify-center gap-2 text-sm font-semibold text-[#52645a]"><LogOut className="h-4 w-4"/>Sign out</button>
  </section></div>;

  if (!session) return <div className="min-h-screen bg-[#172b22] flex items-center justify-center p-4"><section className="w-full max-w-md rounded-3xl bg-[#f8f4eb] p-7 shadow-2xl">
    <div className="mb-8 flex items-center gap-3"><div className="rounded-2xl bg-[#174432] p-3 text-white"><ShieldCheck className="h-7 w-7"/></div><div><p className="text-xs font-bold tracking-[.2em] text-[#a94d2e]">OMULIMI</p><h1 className="text-2xl font-bold">Command Centre</h1></div></div>
    <h2 className="text-lg font-bold">Administrator sign-in</h2><p className="mb-6 mt-1 text-sm text-[#52645a]">Use the authorised administrator account. There is no admin registration.</p>
    <form onSubmit={login} className="space-y-4"><label className="block text-sm font-semibold">Email<input required type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} className="mt-1 w-full rounded-xl border border-[#ded5c3] bg-white px-4 py-3"/></label><label className="block text-sm font-semibold">Password<input required type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} className="mt-1 w-full rounded-xl border border-[#ded5c3] bg-white px-4 py-3"/></label>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<button disabled={busy} className="w-full rounded-xl bg-[#174432] py-3 font-bold text-white disabled:opacity-60">{busy ? 'Signing in…' : 'Sign in securely'}</button></form>
    <a href="/" className="mt-6 flex items-center justify-center gap-2 text-sm font-semibold text-[#52645a]"><ArrowLeft className="h-4 w-4"/>Back to Omulimi</a>
  </section></div>;

  return <div className="min-h-screen bg-[#f1ebdc] text-[#1d2d27]">
    <header className="sticky top-0 z-20 border-b border-[#ded5c3] bg-[#f8f4eb]/95 backdrop-blur"><div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
      <div className="flex items-center gap-3"><div className="rounded-xl bg-[#174432] p-2 text-white"><Sprout className="h-6 w-6"/></div><div><p className="text-[10px] font-bold tracking-[.2em] text-[#a94d2e]">OMULIMI / OPERATIONS</p><h1 className="text-xl font-bold">Command Centre</h1></div></div>
      <div className="flex gap-2"><button onClick={() => setRefresh(v => v + 1)} aria-label="Refresh" className="rounded-xl border border-[#ded5c3] p-2"><RefreshCw className={'h-4 w-4 ' + (loading ? 'animate-spin' : '')}/></button><button onClick={signOut} className="flex items-center gap-2 rounded-xl border border-[#ded5c3] px-3 py-2 text-xs font-semibold"><LogOut className="h-4 w-4"/>Sign out</button></div>
    </div></header>
    <div className="mx-auto grid max-w-7xl gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:py-8">
      <aside className="flex gap-2 overflow-x-auto lg:block lg:space-y-1">{nav.map(item => { const Icon = item.icon; return <button key={item.id} onClick={() => setView(item.id)} className={'flex shrink-0 items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold lg:w-full ' + (view === item.id ? 'bg-[#174432] text-white' : 'text-[#52645a] hover:bg-[#e7eddf]')}><Icon className="h-4 w-4"/>{item.label}</button>; })}<div className="mt-8 hidden rounded-xl border border-[#ded5c3] bg-[#f8f4eb] p-3 text-xs text-[#52645a] lg:block"><ShieldCheck className="mb-2 h-5 w-5 text-[#285b40]"/>Server verifies administrator identity on every protected request. The page address is not the security boundary.</div></aside>
      <main className="min-w-0"><div className="mb-5"><p className="text-xs font-bold uppercase tracking-[.16em] text-[#a94d2e]">Operations</p><h2 className="mt-1 text-3xl font-bold">{nav.find(item => item.id === view)?.label}</h2></div>
        {error && <div role="alert" className="mb-4 flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><CircleAlert className="h-4 w-4 shrink-0"/>{error}</div>}
        {notice && <div role="status" className="mb-4 flex gap-2 rounded-xl border border-[#c9d9c6] bg-[#e7eddf] p-3 text-sm text-[#174432]"><CheckCircle2 className="h-4 w-4"/>{notice}</div>}
        {loading ? <div className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-12 text-center"><Loader2 className="mx-auto h-7 w-7 animate-spin text-[#285b40]"/> <p className="mt-3 text-sm text-[#52645a]">Loading operational data…</p></div> : <>
          {view === 'overview' && <div className="space-y-5"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[['Farmers',counts?.farmers],['Cooperatives',counts?.cooperatives],['Registered farms',counts?.farms],['Soil reports',counts?.soilAssessments],['Kato conversations',counts?.katoConversations]].map(([label,value]) => <div key={String(label)} className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4"><Activity className="h-5 w-5 text-[#285b40]"/><p className="mt-4 text-3xl font-bold tabular-nums">{value ?? '—'}</p><p className="mt-1 text-xs font-semibold text-[#52645a]">{label}</p></div>)}</div>
            <section className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4"><div className="mb-3 flex items-center justify-between"><div><h3 className="font-bold">Recently registered farmers</h3><p className="text-xs text-[#52645a]">Latest eight accounts</p></div><button onClick={() => setView('farmers')} className="text-xs font-bold text-[#285b40]">All farmers →</button></div>{recent.length ? recent.map(f => <div key={f.id} className="flex justify-between gap-3 border-t border-[#e5dccb] py-3"><div><p className="text-sm font-semibold">{f.full_name}</p><p className="text-xs text-[#52645a]">{f.farmer_code}</p></div><span className="text-xs text-[#52645a]">{date(f.created_at)}</span></div>) : <p className="py-5 text-sm text-[#52645a]">No farmer accounts yet.</p>}</section></div>}
          {view === 'farmers' && <section className="overflow-hidden rounded-2xl border border-[#ded5c3] bg-[#f8f4eb]"><div className="border-b border-[#ded5c3] p-4"><h3 className="font-bold">Farmer directory</h3><p className="text-xs text-[#52645a]">Read-only. Passwords and private credentials are never displayed.</p></div>{farmers.map(f => <div key={f.id} className="flex flex-wrap justify-between gap-2 border-b border-[#e5dccb] p-4"><div><p className="font-semibold">{f.full_name}</p><p className="text-xs text-[#52645a]">{f.farmer_code} · {f.cooperativeName}</p></div><span className="text-xs text-[#52645a]">{date(f.created_at)}</span></div>)}<p className="p-3 text-xs text-[#52645a]">Showing up to 250 farmer accounts.</p></section>}
          {view === 'cooperatives' && <section className="space-y-3"><p className="text-sm text-[#52645a]">Activate or deactivate cooperative registration access. Existing farmer records are not deleted.</p>{coops.map(c => <article key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4"><div><div className="flex items-center gap-2"><h3 className="font-bold">{c.name}</h3><span className={'rounded-full px-2 py-1 text-[10px] font-bold ' + (c.is_active ? 'bg-[#e7eddf] text-[#174432]' : 'bg-rose-100 text-rose-700')}>{c.is_active ? 'ACTIVE' : 'INACTIVE'}</span></div><p className="mt-1 text-xs text-[#52645a]">{c.farmerCount} farmers · Added {date(c.created_at)}</p></div><button disabled={busy} onClick={() => void toggleCoop(c)} className={'rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-50 ' + (c.is_active ? 'border border-rose-200 text-rose-700' : 'bg-[#174432] text-white')}>{c.is_active ? 'Deactivate' : 'Activate'}</button></article>)}</section>}
          {view === 'settings' && <section className="max-w-2xl rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-5"><div className="flex items-start gap-3"><Megaphone className="h-6 w-6 text-[#285b40]"/><div><h3 className="font-bold">Farmer app announcement</h3><p className="text-xs text-[#52645a]">Publish a short notice visible in the farmer app.</p></div></div><textarea rows={4} maxLength={240} value={draft} onChange={e => setDraft(e.target.value)} placeholder="Write a farmer-facing announcement…" className="mt-5 w-full rounded-xl border border-[#ded5c3] bg-white p-3 text-sm"/><div className="mt-2 flex items-center justify-between"><span className="text-xs text-[#52645a]">{draft.length}/240</span><button disabled={busy} onClick={() => void publish()} className="rounded-xl bg-[#174432] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Publishing…' : 'Publish announcement'}</button></div><div className="mt-4 rounded-xl border border-dashed border-[#cfc4ae] bg-white/70 p-3"><p className="text-[10px] font-bold uppercase text-[#52645a]">Live preview</p><p className="mt-2 text-sm">{draft.trim() || 'Your announcement will appear here.'}</p></div><p className="mt-3 text-xs text-[#52645a]">Do not publish passwords, personal data or confidential information.</p></section>}
                    {view === 'monitoring' && <section className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[["Farms reviewed", monitoring?.counts.farmsReviewed], ["Open items", monitoring?.signals.filter(item => item.resolutionStatus !== 'resolved').length], ["Resolved", monitoring?.signals.filter(item => item.resolutionStatus === 'resolved').length], ["Evidence gaps", monitoring?.counts.dataGaps], ["Stale evidence", monitoring?.counts.staleEvidence], ["Overdue follow-ups", monitoring?.counts.followUps]].map(([label, value]) => <div key={String(label)} className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4"><p className="text-2xl font-bold tabular-nums">{value ?? '—'}</p><p className="mt-1 text-xs font-semibold text-[#52645a]">{label}</p></div>)}
            </div>
            <div className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">Farm evidence and follow-up queue</h3><p className="mt-1 text-xs text-[#52645a]">Checks registration completeness, stale soil evidence and due care-plan reviews. Missing data is not treated as proof of agronomic risk.</p></div><span className="rounded-full bg-white px-2.5 py-1 text-[10px] text-[#52645a]">{monitoring?.counts.farmsReviewed ?? 0} farms scanned</span></div>
              <div className="mt-3 space-y-2">
                {monitoring?.signals.length ? monitoring.signals.map(signal => <article key={signal.id} className="rounded-xl border border-[#e5dccb] bg-white/80 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-bold">{signal.title}</p><p className="mt-1 text-[10px] text-[#52645a]">{signal.farm}{signal.district ? ' · ' + signal.district : ''}{signal.subcounty ? ' · ' + signal.subcounty : ''}</p></div><div className="flex flex-wrap gap-1"><span className={'rounded-full px-2.5 py-1 text-[10px] font-bold ' + (signal.severity === 'attention' ? 'bg-[#f8e8df] text-[#8a432d]' : signal.severity === 'watch' ? 'bg-[#e7eddf] text-[#174432]' : 'bg-[#eeeae1] text-[#625c50]')}>{signal.severity === 'attention' ? 'Follow up' : signal.severity === 'watch' ? 'Check record' : 'Data gap'}</span><span className={'rounded-full px-2.5 py-1 text-[10px] font-bold ' + (signal.resolutionStatus === 'resolved' ? 'bg-[#e7eddf] text-[#174432]' : 'bg-[#f4ead4] text-[#805b2b]')}>{signal.resolutionStatus === 'resolved' ? 'Resolved' : 'Open'}</span></div></div>
                  <p className="mt-2 text-xs leading-relaxed text-[#52645a]">{signal.detail}</p><p className="mt-2 text-xs font-semibold text-[#285b40]">Next action: {signal.action}</p>
                  {signal.resolutionStatus === 'resolved' && signal.resolutionNote && <p className="mt-2 rounded-lg bg-[#e7eddf] p-2 text-xs text-[#174432]">Resolution note: {signal.resolutionNote}</p>}
                  <label className="mt-3 block text-xs font-semibold text-[#52645a]">{signal.resolutionStatus === 'resolved' ? 'Update resolution note' : 'Resolution / follow-up note'}<textarea rows={2} maxLength={500} value={monitoringNotes[signal.id] ?? signal.resolutionNote ?? ''} onChange={event => setMonitoringNotes(current => ({ ...current, [signal.id]: event.target.value }))} placeholder="Record what was checked or corrected…" className="mt-1 w-full rounded-xl border border-[#ded5c3] bg-white p-3 text-xs font-normal"/></label>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><p className="text-[10px] text-[#78857b]">{signal.resolvedAt ? 'Resolved ' + new Date(signal.resolvedAt).toLocaleString('en-UG') : 'Awaiting review'}</p><button type="button" disabled={busy} onClick={() => void updateMonitoringSignal(signal, signal.resolutionStatus === 'resolved' ? 'open' : 'resolved')} className="rounded-xl bg-[#174432] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : signal.resolutionStatus === 'resolved' ? 'Reopen item' : 'Mark resolved'}</button></div>
                </article>) : <p className="py-5 text-center text-sm text-[#52645a]">No monitoring signals found in the farms reviewed.</p>}
              </div>
              {monitoring?.truncated && <p className="mt-3 text-xs text-[#8a432d]">Showing the first 150 signals. Refine the queue in a later monitoring pass.</p>}
              <p className="mt-3 text-[10px] text-[#78857b]">Generated {monitoring?.generatedAt ? date(monitoring.generatedAt) : '—'} · Up to 500 farms are reviewed per request.</p>
            </div>
          </section>}
          {view === 'watchdog' && session && <WatchdogConsole session={session}/>} 
          {view === 'activity' && <section className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4"><h3 className="font-bold">Administrative audit trail</h3><p className="mb-3 text-xs text-[#52645a]">Latest 100 actions performed through this console.</p>{activity.length ? activity.map(a => <div key={a.id} className="border-t border-[#e5dccb] py-3"><div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold">{a.action.replaceAll('_',' ')}</p><span className="text-xs text-[#52645a]">{date(a.created_at)}</span></div><p className="mt-1 text-xs text-[#52645a]">{a.target_type}{a.target_id ? ' · ' + a.target_id : ''}</p></div>) : <p className="py-6 text-center text-sm text-[#52645a]">No admin actions recorded yet.</p>}</section>}
          {view === 'feedback' && <section className="space-y-3">
            <div className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold">Guidance quality signals</h3><p className="mt-1 text-xs text-[#52645a]">Patterns are grouped by crop and issue. Each farmer contributes only their latest report per group.</p></div><span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#52645a]">Minimum 5 farmers</span></div>
              <div className="mt-3 space-y-2">
                {qualitySignals.length ? qualitySignals.map((signal, index) => <article key={signal.crop + signal.issue + index} className="rounded-xl border border-[#e5dccb] bg-white/80 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-bold">{signal.crop} · {signal.issue}</p><p className="mt-1 text-[10px] text-[#52645a]">{signal.distinctFarmers} distinct farmers · {signal.carePlansReviewed} care plans reviewed</p></div>
                    <span className={'rounded-full px-2.5 py-1 text-[10px] font-bold ' + (signal.evidenceLevel === 'review_recommended' ? 'bg-[#f8e8df] text-[#8a432d]' : signal.evidenceLevel === 'early_signal' ? 'bg-[#e7eddf] text-[#174432]' : 'bg-[#eeeae1] text-[#625c50]')}>{signal.evidenceLevel === 'review_recommended' ? 'Human review recommended' : signal.evidenceLevel === 'early_signal' ? 'Early signal' : 'Collecting evidence'}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div><p className="text-lg font-bold tabular-nums">{signal.positiveRate === null ? '—' : signal.positiveRate + '%'}</p><p className="text-[10px] text-[#52645a]">Reported improved</p></div>
                    <div><p className="text-lg font-bold tabular-nums">{signal.concernRate === null ? '—' : signal.concernRate + '%'}</p><p className="text-[10px] text-[#52645a]">Reported worsened</p></div>
                    <div><p className="text-lg font-bold tabular-nums">{signal.unchanged}</p><p className="text-[10px] text-[#52645a]">No change</p></div>
                    <div><p className="text-lg font-bold tabular-nums">{signal.unsure}</p><p className="text-[10px] text-[#52645a]">Unsure</p></div>
                  </div>
                  <p className="mt-2 text-[10px] leading-relaxed text-[#52645a]">{signal.interpretation}</p>
                </article>) : <p className="py-4 text-center text-xs text-[#52645a]">No feedback patterns can be calculated yet.</p>}
              </div>
              <p className="mt-2 text-[10px] text-[#78857b]">Percentages exclude “not sure” reports. These are observational signals, not proof of treatment effectiveness.</p>
            </div>
            <div className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4">
              <h3 className="font-bold">Farmer-reported guidance outcomes</h3>
              <p className="mt-1 text-xs text-[#52645a]">These are farmer reports after care-plan review dates. They are useful feedback signals, not independently verified diagnoses or proof that a treatment caused an outcome.</p>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {([{ key: 'improved', label: 'Improved' }, { key: 'unchanged', label: 'No change' }, { key: 'worsened', label: 'Worsened' }, { key: 'unsure', label: 'Not sure' }] as const).map(item => <div key={item.key} className="rounded-xl bg-white/80 p-3"><p className="text-xl font-bold tabular-nums">{guidanceFeedback.filter(report => report.outcome === item.key).length}</p><p className="text-[10px] font-semibold text-[#52645a]">{item.label}</p></div>)}
              </div>
              <p className="mt-2 text-[10px] text-[#78857b]">Latest {guidanceFeedback.length} reports · up to 150 records</p>
            </div>
            {guidanceFeedback.length ? guidanceFeedback.map(report => <article key={report.id} className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-bold">{report.crop} · {report.issue}</p><p className="mt-1 text-xs text-[#52645a]">{report.farmer}{report.farmerCode ? ' · ' + report.farmerCode : ''} · {report.farm}</p><p className="mt-1 text-xs text-[#78857b]">{report.district || 'District not recorded'}</p></div>
                <span className={'rounded-full px-2.5 py-1 text-[10px] font-bold ' + (report.outcome === 'improved' ? 'bg-[#e7eddf] text-[#174432]' : report.outcome === 'worsened' ? 'bg-[#f8e8df] text-[#8a432d]' : 'bg-white text-[#52645a]')}>{({ improved: 'Improved', unchanged: 'No change', worsened: 'Worsened', unsure: 'Not sure' } as Record<GuidanceFeedback['outcome'], string>)[report.outcome]}</span>
              </div>
              <p className="mt-3 text-[10px] text-[#78857b]">Reported {new Date(report.occurredAt).toLocaleString('en-UG')}</p>
            </article>) : <div className="rounded-2xl border border-dashed border-[#cfc4ae] bg-[#f8f4eb] p-8 text-center text-sm text-[#52645a]">No guidance outcome reports have been submitted yet. Reports will appear here after farmers review their care plans.</div>}
          </section>}
          {view === 'support' && <section className="space-y-3">
            <div className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4"><h3 className="font-bold">Incoming farmer help requests</h3><p className="mt-1 text-xs text-[#52645a]">Requests are created when a farmer selects “Need help” on a farm priority. Updates are recorded in the farm event history.</p><div className="mt-3 flex flex-wrap gap-2 text-xs"><span className="rounded-full bg-[#f4ead4] px-2.5 py-1 font-semibold text-[#805b2b]">{supportRequests.filter(item => item.status === 'open').length} open</span><span className="rounded-full bg-[#e7eddf] px-2.5 py-1 font-semibold text-[#174432]">{supportRequests.filter(item => item.status !== 'open' && item.status !== 'resolved').length} in progress</span><span className="rounded-full bg-white px-2.5 py-1 font-semibold text-[#52645a]">{supportRequests.filter(item => item.status === 'resolved').length} resolved</span></div></div>
            {supportRequests.length ? supportRequests.map(request => <article key={request.id} className="rounded-2xl border border-[#ded5c3] bg-[#f8f4eb] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-bold">{request.title}</p><p className="mt-1 text-xs text-[#52645a]">{request.farmer}{request.farmerCode ? ' · ' + request.farmerCode : ''} · {request.farm}</p><p className="mt-1 text-xs text-[#78857b]">{[request.subcounty, request.district].filter(Boolean).join(', ') || 'Location not recorded'} · {request.crop || 'Crop not specified'}</p></div><span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold uppercase text-[#52645a]">{request.status.replaceAll('_',' ')}</span></div>
              <p className="mt-3 text-[11px] text-[#78857b]">Requested {new Date(request.occurredAt).toLocaleString('en-UG')}</p>
              {request.status !== 'resolved' && <label className="mt-3 block text-xs font-semibold text-[#52645a]">Message for farmer<textarea rows={2} maxLength={500} value={supportNotes[request.id] ?? request.note ?? ''} onChange={event => setSupportNotes(current => ({ ...current, [request.id]: event.target.value }))} placeholder="Write practical follow-up guidance or an update…" className="mt-1 w-full rounded-xl border border-[#ded5c3] bg-white p-3 text-xs font-normal"/></label>}
              <div className="mt-3 flex flex-wrap items-center gap-2"><label className="text-xs font-semibold text-[#52645a]" htmlFor={'support-status-' + request.id}>Update status</label><select id={'support-status-' + request.id} value={request.status} disabled={busy || request.status === 'resolved'} onChange={event => void updateSupportRequest(request, event.target.value as SupportRequest['status'])} className="rounded-lg border border-[#ded5c3] bg-white px-3 py-2 text-xs"><option value="open">Open</option><option value="investigating">Investigating</option><option value="guidance_sent">Guidance sent</option><option value="resolved">Resolved</option></select></div>
            </article>) : <div className="rounded-2xl border border-dashed border-[#cfc4ae] bg-[#f8f4eb] p-8 text-center text-sm text-[#52645a]">No farmer help requests have been recorded yet.</div>}
          </section>}
        </>}
      </main>
    </div><footer className="mx-auto max-w-7xl px-4 pb-6 text-xs text-[#52645a] sm:px-6"><ShieldCheck className="mr-1 inline h-3 w-3"/>Server-verified administrator access</footer></div>;
}
