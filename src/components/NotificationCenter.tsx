import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ExternalLink, Loader2, MapPin, ShieldCheck, RefreshCw, ChevronRight, CheckCheck, Sprout, Search } from 'lucide-react';
import { supabase } from '../lib/supabase';
import KatoEventInbox from './KatoEventInbox';

type IntelligenceItem = {
  id: string; title: string; summary: string | null; canonical_url: string | null;
  category: 'threat' | 'news' | 'opportunity' | 'market' | 'research' | 'environment';
  geography_scope: 'global' | 'national' | 'region' | 'district' | 'local';
  region: string | null; district: string | null; affected_crops: string[];
  affected_livestock: string[]; published_at: string | null; source_name: string;
  verification_status: 'unverified' | 'corroborating' | 'verified' | 'disputed' | 'expired';
  confidence: number | null; expires_at: string | null;
};
type NotificationRow = {
  id: string; read_at: string | null; created_at: string; relevance_reason: string;
  item: IntelligenceItem | null;
  farm: { label: string; district_name: string; village: string | null; parish: string | null; subcounty: string | null } | null;
};
type FilterKey = 'all' | 'threat' | 'opportunity' | 'market' | 'news' | 'unread';
const LABELS: Record<IntelligenceItem['category'], string> = {
  threat: 'Risk', news: 'Briefing', opportunity: 'Opportunity',
  market: 'Market', research: 'Research', environment: 'Environment',
};
const TONES: Record<IntelligenceItem['category'], string> = {
  threat: 'text-[#E58D7E]', news: 'text-[#A9C4D9]', opportunity: 'text-[#D0CA83]',
  market: 'text-[#E1BD78]', research: 'text-[#C2A9DD]', environment: 'text-[#9DD0C6]',
};
function dateLabel(value: string | null | undefined) {
  if (!value) return 'Date not provided';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date not provided' : date.toLocaleDateString('en-UG', { day: 'numeric', month: 'short', year: 'numeric' });
}
function ageLabel(value: string) {
  const ms = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(ms) || ms < 0) return dateLabel(value);
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return 'Just now';
  if (hours < 24) return hours + 'h ago';
  const days = Math.floor(hours / 24);
  return days === 1 ? 'Yesterday' : days + ' days ago';
}
export default function NotificationCenter({ userId }: { userId: string }) {
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [katoUnreadCount, setKatoUnreadCount] = useState(0);
  const loadNotifications = useCallback(async () => {
    setLoading(true); setError(null);
    const { data, error: queryError } = await supabase.from('farmer_notifications')
      .select('id,read_at,created_at,relevance_reason,item:agri_intelligence_items!farmer_notifications_item_id_fkey(id,title,summary,canonical_url,category,geography_scope,region,district,affected_crops,affected_livestock,published_at,source_name,verification_status,confidence,expires_at),farm:farms!farmer_notifications_farm_id_fkey(label,district_name,village,parish,subcounty)')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
    if (queryError) { setError('Updates could not be loaded. Please try again.'); setRows([]); }
    else setRows((data || []) as unknown as NotificationRow[]);
    setLoading(false);
  }, [userId]);
  useEffect(() => { void loadNotifications(); }, [loadNotifications]);
  const unread = useMemo(() => rows.filter(row => !row.read_at).length + katoUnreadCount, [rows, katoUnreadCount]);
  const selected = rows.find(row => row.id === selectedId) || null;
  const filtered = useMemo(() => rows.filter(row => {
    if (!row.item) return false;
    if (filter === 'unread' && row.read_at) return false;
    if (filter !== 'all' && filter !== 'unread' && row.item.category !== filter) return false;
    const term = search.trim().toLowerCase();
    return !term || [row.item.title, row.item.summary, row.item.source_name, row.farm?.label, row.relevance_reason].filter(Boolean).join(' ').toLowerCase().includes(term);
  }), [rows, filter, search]);
  const markRead = async (row: NotificationRow) => {
    if (row.read_at) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await supabase.from('farmer_notifications').update({ read_at: readAt }).eq('id', row.id).eq('user_id', userId);
    if (!updateError) setRows(current => current.map(item => item.id === row.id ? { ...item, read_at: readAt } : item));
  };
  const openRow = (row: NotificationRow) => { setSelectedId(row.id); void markRead(row); };
  const markAllRead = async () => {
    if (!rows.some(row => !row.read_at)) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await supabase.from('farmer_notifications').update({ read_at: readAt }).eq('user_id', userId).is('read_at', null);
    if (!updateError) setRows(current => current.map(row => row.read_at ? row : { ...row, read_at: readAt }));
  };
  const priority = rows.find(row => row.item && !row.read_at && row.item.category === 'threat' && row.item.verification_status !== 'expired' && (!row.item.expires_at || new Date(row.item.expires_at).getTime() > Date.now()));
  const filters: { id: FilterKey; label: string }[] = [
    { id: 'all', label: 'All updates' }, { id: 'unread', label: 'Unread' }, { id: 'threat', label: 'Risks' },
    { id: 'opportunity', label: 'Opportunities' }, { id: 'market', label: 'Markets' }, { id: 'news', label: 'Briefings' },
  ];
  const shell = 'min-h-[calc(100dvh-150px)] bg-[#0E2319] px-5 pb-28 pt-7 text-white sm:px-7';
  if (selected?.item) {
    const item = selected.item;
    return <div className={shell}><article className="mx-auto max-w-2xl">
      <button type="button" onClick={() => setSelectedId(null)} className="mb-8 inline-flex items-center gap-2 text-xs font-semibold text-[#A3B899] hover:text-white"><ArrowLeft className="h-4 w-4"/> Updates</button>
      <p className={'text-[11px] font-bold uppercase tracking-[.18em] ' + TONES[item.category]}>{LABELS[item.category]} <span className="px-2 text-[#607566]">/</span>{ageLabel(selected.created_at)}</p>
      <h1 className="mt-4 max-w-xl text-[30px] font-semibold leading-[1.12] tracking-[-.045em] sm:text-[36px]">{item.title}</h1>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[#A3B899]"><span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5"/>{item.geography_scope === 'national' ? 'Uganda · National' : [item.region, item.district].filter(Boolean).join(' · ') || 'Coverage not specified'}</span>{selected.farm?.label && <span>For {selected.farm.label}</span>}</div>
      <div className="my-7 h-px bg-white/10"/>
      <p className="whitespace-pre-line text-[15px] leading-[1.9] text-[#D5E2D8]">{item.summary || 'The source did not provide an additional summary.'}</p>
      {selected.relevance_reason && <div className="mt-8 border-l-2 border-[#719579] pl-4"><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#91B69A]">Why it matters to this farm</p><p className="mt-2 text-sm leading-7 text-[#D4E1D6]">{selected.relevance_reason}</p></div>}
      <section className="mt-9 border-y border-white/10 py-5">
        <h2 className="text-[10px] font-bold uppercase tracking-[.17em] text-[#91B69A]">Source & reliability</h2>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 text-xs">
          <div><dt className="text-[#819989]">Source</dt><dd className="mt-1 text-[#E5EEE7]">{item.source_name}</dd></div>
          <div><dt className="text-[#819989]">Published</dt><dd className="mt-1 text-[#E5EEE7]">{dateLabel(item.published_at)}</dd></div>
          <div><dt className="text-[#819989]">Verification</dt><dd className="mt-1 flex items-center gap-1.5 text-[#E5EEE7]">{item.verification_status.replace('_', ' ')} {item.verification_status === 'verified' && <ShieldCheck className="h-3.5 w-3.5 text-[#70C989]"/>}</dd></div>
          {item.confidence !== null && <div><dt className="text-[#819989]">Assessment confidence</dt><dd className="mt-1 text-[#E5EEE7]">{Math.round(item.confidence * 100)}%</dd></div>}
          {item.affected_crops?.length > 0 && <div><dt className="text-[#819989]">Crops</dt><dd className="mt-1 text-[#E5EEE7]">{item.affected_crops.join(', ')}</dd></div>}
          {item.affected_livestock?.length > 0 && <div><dt className="text-[#819989]">Livestock</dt><dd className="mt-1 text-[#E5EEE7]">{item.affected_livestock.join(', ')}</dd></div>}
          {item.expires_at && <div><dt className="text-[#819989]">Valid until</dt><dd className="mt-1 text-[#E5EEE7]">{dateLabel(item.expires_at)}</dd></div>}
        </dl>
      </section>
      {item.canonical_url && <a href={item.canonical_url} target="_blank" rel="noopener noreferrer" className="mt-7 inline-flex items-center gap-2 text-sm font-semibold text-[#9DD6A7] hover:text-white">Read original source <ExternalLink className="h-4 w-4"/></a>}
      <p className="mt-4 max-w-lg text-[10px] leading-5 text-[#819989]">Check the original source, dates and eligibility before acting. A source link does not mean an opportunity is verified for your farm.</p>
    </article></div>;
  }
  return <div className={shell}><div className="mx-auto max-w-3xl">
    <header className="flex items-end justify-between gap-4 border-b border-white/10 pb-5">
      <div><p className="text-[10px] font-semibold uppercase tracking-[.2em] text-[#91B69A]">Omulimi / Field notes</p><h1 className="mt-2 text-[34px] font-semibold leading-none tracking-[-.055em] sm:text-[42px]">Updates<span className="text-[#719579]">.</span></h1><p className="mt-3 max-w-md text-[13px] leading-6 text-[#A3B899]">What has changed across your farms, and what deserves your attention.</p></div>
      <button type="button" onClick={() => void loadNotifications()} aria-label="Refresh updates" className="mb-1 border-b border-white/20 p-2 text-[#A3B899] hover:text-white">{loading ? <Loader2 className="h-4 w-4 animate-spin"/> : <RefreshCw className="h-4 w-4"/>}</button>
    </header>
    <div className="flex items-center justify-between gap-3 py-4 text-xs">
      <p className="font-medium text-[#DCE8DE]">{unread ? <><span className="text-white">{unread}</span> unread</> : 'You are all caught up.'}</p>
      <button type="button" onClick={() => void markAllRead()} disabled={!rows.some(row => !row.read_at)} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#9DD6A7] disabled:opacity-35"><CheckCheck className="h-3.5 w-3.5"/> Mark all read</button>
    </div>
    {priority?.item && <button type="button" onClick={() => openRow(priority)} className="group mb-8 block w-full border-y border-[#9B6255]/50 py-4 text-left">
      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.17em] text-[#E58D7E]"><span className="h-1.5 w-1.5 rounded-full bg-[#E58D7E]"/> Needs attention <span className="font-normal tracking-normal text-[#A88D85]">/ {priority.item.district || priority.farm?.district_name || 'Farm alert'}</span></div>
      <div className="mt-2 flex items-start justify-between gap-4"><h2 className="max-w-xl text-lg font-semibold leading-6 tracking-[-.02em]">{priority.item.title}</h2><ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#E58D7E] transition-transform group-hover:translate-x-1"/></div>
      <p className="mt-1 max-w-2xl text-xs leading-6 text-[#C9B8B1]">{priority.item.summary || priority.relevance_reason || 'Open this alert to review the details.'}</p>
    </button>}
    <section className="mb-9">
      <div className="mb-3 flex items-center gap-2"><Sprout className="h-4 w-4 text-[#91B69A]"/><h2 className="text-sm font-semibold">Kato follow-ups</h2>{katoUnreadCount > 0 && <span className="text-[10px] text-[#9DD6A7]">{katoUnreadCount} new</span>}</div>
      <div className="border-y border-white/10 py-3"><KatoEventInbox userId={userId} open={true} onUnreadCountChange={setKatoUnreadCount}/></div>
    </section>
    <section>
      <div className="flex items-end justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#91B69A]">From your sources</p><h2 className="mt-1 text-xl font-semibold tracking-[-.03em]">The latest</h2></div><span className="text-[10px] text-[#819989]">{filtered.length} items</span></div>
      <label className="mt-4 flex items-center gap-3 border-b border-white/15 py-2.5 text-[#91A797] focus-within:border-[#719579]"><Search className="h-4 w-4"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search updates" className="w-full bg-transparent text-xs text-white outline-none placeholder:text-[#718A79]"/></label>
      <div className="mt-3 flex gap-4 overflow-x-auto border-b border-white/10 pb-3">{filters.map(option => <button key={option.id} type="button" onClick={() => setFilter(option.id)} className={'shrink-0 border-b-2 pb-1 text-[11px] font-semibold transition ' + (filter === option.id ? 'border-[#9DD6A7] text-white' : 'border-transparent text-[#819989] hover:text-[#D5E2D8]')}>{option.label}</button>)}</div>
      {error && <div role="alert" className="mt-4 border-l-2 border-[#E58D7E] pl-3 py-2 text-xs text-[#E6B5AA]">{error}<button type="button" onClick={() => void loadNotifications()} className="ml-2 font-semibold underline">Try again</button></div>}
      {loading && rows.length === 0 && <div className="flex items-center justify-center py-12 text-xs text-[#9FB2A4]"><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Loading updates…</div>}
      {!loading && filtered.length === 0 && <div className="py-12 text-center"><p className="text-sm font-semibold">{search || filter !== 'all' ? 'No matching updates' : 'Nothing new to report'}</p><p className="mx-auto mt-2 max-w-xs text-xs leading-6 text-[#91A797]">{search || filter !== 'all' ? 'Try another filter or search term.' : 'When reliable information is matched to your farms, it will appear here.'}</p></div>}
      <div>{filtered.map((row, index) => {
        const item = row.item!;
        return <button key={row.id} type="button" onClick={() => openRow(row)} className="group block w-full border-b border-white/[.09] py-5 text-left">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[.13em]"><span className={'font-bold ' + TONES[item.category]}>{LABELS[item.category]}</span>{!row.read_at && <span className="h-1 w-1 rounded-full bg-[#9DD6A7]"/>}<span className="ml-auto normal-case tracking-normal text-[#819989]">{ageLabel(row.created_at)}</span></div>
          <div className="mt-2 flex items-start justify-between gap-4"><h3 className="max-w-2xl text-[15px] font-semibold leading-6 tracking-[-.015em] text-[#EAF1EB] group-hover:text-white">{item.title}</h3><ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#718A79] transition-transform group-hover:translate-x-1"/></div>
          <p className="mt-1 line-clamp-2 max-w-2xl text-xs leading-6 text-[#AFC1B2]">{item.summary || row.relevance_reason || 'Open to review this update.'}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#819989]"><span>{row.farm?.label || 'Your farms'}</span><span>·</span><span>{item.source_name}</span>{item.verification_status === 'verified' && <span className="inline-flex items-center gap-1 text-[#9DD6A7]"><ShieldCheck className="h-3 w-3"/> Verified source</span>}</div>
        </button>;
      })}</div>
    </section>
    <p className="mt-8 max-w-2xl text-[10px] leading-5 text-[#728A79]">Updates reflect information available from your farm records and connected sources. An empty feed does not mean every risk has been ruled out.</p>
  </div></div>;
}
