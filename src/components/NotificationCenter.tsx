import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, ArrowLeft, ExternalLink, Loader2, MapPin, ShieldCheck, RefreshCw, ChevronRight, CheckCheck, Sprout, TrendingUp, Newspaper, Leaf, Filter, Search } from 'lucide-react';
import { supabase } from '../lib/supabase';
import KatoEventInbox from './KatoEventInbox';

type IntelligenceItem = {
  id: string; title: string; summary: string | null; canonical_url: string;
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
  threat: 'Risk alert', news: 'Agricultural briefing', opportunity: 'Opportunity',
  market: 'Market update', research: 'Research', environment: 'Environment',
};
const STYLES: Record<IntelligenceItem['category'], string> = {
  threat: 'border-[#75443B]/50 bg-[#35251F] text-[#E58D7E]',
  news: 'border-[#53677B]/40 bg-[#202D35] text-[#A9C4D9]',
  opportunity: 'border-[#747044]/40 bg-[#30301F] text-[#D0CA83]',
  market: 'border-[#78613A]/40 bg-[#332C20] text-[#E1BD78]',
  research: 'border-[#625078]/40 bg-[#2B2635] text-[#C2A9DD]',
  environment: 'border-[#416D68]/40 bg-[#1D302D] text-[#9DD0C6]',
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
    const ids = rows.filter(row => !row.read_at).map(row => row.id);
    if (!ids.length) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await supabase.from('farmer_notifications').update({ read_at: readAt }).eq('user_id', userId).is('read_at', null);
    if (!updateError) setRows(current => current.map(row => row.read_at ? row : { ...row, read_at: readAt }));
  };
  const priority = rows.find(row => row.item && !row.read_at && row.item.category === 'threat' && row.item.verification_status !== 'expired' && (!row.item.expires_at || new Date(row.item.expires_at).getTime() > Date.now()));
  const filters: { id: FilterKey; label: string }[] = [
    { id: 'all', label: 'All' }, { id: 'unread', label: 'Unread' }, { id: 'threat', label: 'Risks' },
    { id: 'opportunity', label: 'Opportunities' }, { id: 'market', label: 'Markets' }, { id: 'news', label: 'Briefings' },
  ];
  if (selected?.item) {
    const item = selected.item;
    return <div className="min-h-[calc(100dvh-150px)] bg-[#0E2319] px-4 pb-28 pt-5 text-white sm:px-6">
      <div className="mx-auto max-w-3xl">
        <button type="button" onClick={() => setSelectedId(null)} className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-[#A3B899]"><ArrowLeft className="h-4 w-4"/> Back to Updates</button>
        <div className="rounded-[22px] border border-white/[.09] bg-[#142F22] p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={'rounded-full border px-3 py-1.5 text-[10px] font-semibold ' + STYLES[item.category]}>{LABELS[item.category]}</span>
            <span className="text-[11px] text-[#91A797]">{ageLabel(selected.created_at)}</span>
          </div>
          <h1 className="mt-4 text-[25px] font-semibold leading-tight tracking-[-.035em]">{item.title}</h1>
          <div className="mt-3 flex items-center gap-2 text-xs text-[#A3B899]"><MapPin className="h-3.5 w-3.5"/>{item.geography_scope === 'national' ? 'Uganda · National coverage' : [item.region, item.district].filter(Boolean).join(' · ') || 'Geographic coverage not specified'}</div>
          <p className="mt-5 whitespace-pre-line text-sm leading-7 text-[#D5E2D8]">{item.summary || 'The source did not provide an additional summary.'}</p>
          {selected.relevance_reason && <div className="mt-5 rounded-xl border border-[#52705A]/40 bg-[#1A3A29] p-4"><p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#9BC7A1]">Why this reached your feed</p><p className="mt-2 text-sm leading-6 text-[#D4E1D6]">{selected.relevance_reason}</p></div>}
          <div className="mt-5 rounded-xl border border-white/[.07] bg-[#10251B] p-4 text-xs leading-6 text-[#AFC1B2]">
            <p><strong className="text-white">Source:</strong> {item.source_name}</p>
            <p><strong className="text-white">Published:</strong> {dateLabel(item.published_at)}</p>
            <p className="flex items-center gap-1.5"><strong className="text-white">Verification:</strong> {item.verification_status.replace('_', ' ')} {item.verification_status === 'verified' && <ShieldCheck className="h-3.5 w-3.5 text-[#70C989]"/>}</p>
            {item.confidence !== null && <p><strong className="text-white">Assessment confidence:</strong> {Math.round(item.confidence * 100)}%</p>}
            {selected.farm && <p><strong className="text-white">Matched farm:</strong> {[selected.farm.label, selected.farm.subcounty, selected.farm.district_name].filter(Boolean).join(' · ')}</p>}
            {item.affected_crops?.length > 0 && <p><strong className="text-white">Crops:</strong> {item.affected_crops.join(', ')}</p>}
            {item.affected_livestock?.length > 0 && <p><strong className="text-white">Livestock:</strong> {item.affected_livestock.join(', ')}</p>}
            {item.expires_at && <p><strong className="text-white">Valid until:</strong> {dateLabel(item.expires_at)}</p>}
          </div>
          <a href={item.canonical_url} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#2F9850] px-4 py-3.5 text-sm font-semibold text-[#071B10]">Read original source <ExternalLink className="h-4 w-4"/></a>
          <p className="mt-3 text-center text-[10px] leading-4 text-[#8FA697]">Check the original source, dates and eligibility before acting. Opening a source does not mean an opportunity is verified for your farm.</p>
        </div>
      </div>
    </div>;
  }
  return <div className="min-h-[calc(100dvh-150px)] bg-[#0E2319] px-4 pb-28 pt-5 text-white sm:px-6">
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/[.09] bg-[#183526] text-[#8CD49A]"><Bell className="h-5 w-5"/></div>
        <div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-[.17em] text-[#91B69A]">Your farm, kept in the loop</p><h1 className="mt-1 text-[27px] font-semibold tracking-[-.04em]">Updates</h1><p className="mt-1 text-xs leading-5 text-[#A3B899]">Important developments and actions selected for your farms.</p></div>
        <button type="button" onClick={() => void loadNotifications()} aria-label="Refresh updates" className="rounded-full border border-white/[.1] bg-white/[.04] p-2.5 text-[#C6D5C9]">{loading ? <Loader2 className="h-4 w-4 animate-spin"/> : <RefreshCw className="h-4 w-4"/>}</button>
      </header>
      <div className="flex items-center justify-between rounded-xl border border-white/[.07] bg-[#142F22] px-4 py-3">
        <div><p className="text-sm font-semibold">{unread ? unread + ' unread updates' : 'You’re up to date'}</p><p className="mt-0.5 text-[11px] text-[#91A797]">News and alerts matched to your farm context</p></div>
        <button type="button" onClick={() => void markAllRead()} disabled={!rows.some(row => !row.read_at)} className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#9DD6A7] disabled:opacity-40"><CheckCheck className="h-4 w-4"/> Mark read</button>
      </div>
      {priority?.item && <button type="button" onClick={() => openRow(priority)} className="w-full rounded-[20px] border border-[#A75E4E]/35 bg-[#2B211E] p-4 text-left">
        <div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#59352D] text-[#E58D7E]"><Bell className="h-4 w-4"/></span><span className="text-[10px] font-bold uppercase tracking-[.14em] text-[#E58D7E]">Needs attention</span><span className="ml-auto text-[10px] text-[#B99A91]">Priority update</span></div>
        <h2 className="mt-3 text-base font-semibold leading-6">{priority.item.title}</h2>
        <p className="mt-1 line-clamp-2 text-xs leading-5 text-[#D1BDB6]">{priority.item.summary || priority.relevance_reason || 'Open to review why this alert matters.'}</p>
        <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#E58D7E]">Review alert <ChevronRight className="h-4 w-4"/></span>
      </button>}
      <section className="rounded-[20px] border border-white/[.08] bg-[#142F22] p-4">
        <div className="flex items-center gap-2"><Sprout className="h-4 w-4 text-[#85CB91]"/><h2 className="text-sm font-semibold">Kato follow-ups</h2><span className="ml-auto text-[10px] text-[#8FA697]">Farm check-ins & briefings</span></div>
        <div className="mt-3"><KatoEventInbox userId={userId} open={true} onUnreadCountChange={setKatoUnreadCount}/></div>
      </section>
      <section>
        <div className="mb-3 flex items-center justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[.14em] text-[#8FAE96]">Your feed</p><h2 className="mt-1 text-lg font-semibold">What’s happening</h2></div><span className="text-[10px] text-[#819989]">{filtered.length} updates</span></div>
        <div className="flex items-center gap-2 rounded-xl border border-white/[.09] bg-[#142F22] px-3"><Search className="h-4 w-4 text-[#8FA697]"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search your updates" className="h-11 min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-[#718A79]"/></div>
        <div className="mt-3 flex gap-2 overflow-x-auto pb-2">{filters.map(option => <button key={option.id} type="button" onClick={() => setFilter(option.id)} className={'shrink-0 rounded-full border px-3.5 py-2 text-[11px] font-semibold transition ' + (filter === option.id ? 'border-[#397B4B] bg-[#21452D] text-[#B9E4C0]' : 'border-white/[.09] bg-[#142F22] text-[#9EB3A3]')}>{option.label}</button>)}</div>
        {error && <div role="alert" className="mt-3 rounded-xl border border-[#A75E4E]/30 bg-[#2B211E] p-3 text-xs text-[#E6B5AA]">{error}<button type="button" onClick={() => void loadNotifications()} className="ml-2 font-semibold underline">Try again</button></div>}
        {loading && rows.length === 0 && <div className="flex items-center justify-center py-12 text-xs text-[#9FB2A4]"><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Loading your updates…</div>}
        {!loading && filtered.length === 0 && <div className="mt-3 rounded-2xl border border-dashed border-white/[.12] bg-[#142F22]/55 px-5 py-9 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1E3A2A] text-[#83C991]"><Leaf className="h-5 w-5"/></div><h3 className="mt-3 text-sm font-semibold">{search || filter !== 'all' ? 'No matching updates' : 'Nothing new to report'}</h3><p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-[#91A797]">{search || filter !== 'all' ? 'Try another filter or search term.' : 'When reliable information or a useful development is matched to your farms, it will appear here.'}</p></div>}
        <div className="mt-3 space-y-2">{filtered.map(row => {
          const item = row.item!;
          return <button key={row.id} type="button" onClick={() => openRow(row)} className={'w-full rounded-2xl border p-4 text-left transition ' + (row.read_at ? 'border-white/[.07] bg-[#142F22]/70' : 'border-white/[.13] bg-[#173625]')}>
            <div className="flex items-center gap-2"><span className={'rounded-full border px-2.5 py-1 text-[10px] font-semibold ' + STYLES[item.category]}>{LABELS[item.category]}</span>{!row.read_at && <span className="h-1.5 w-1.5 rounded-full bg-[#70CF83]"/>}<span className="ml-auto text-[10px] text-[#819989]">{ageLabel(row.created_at)}</span></div>
            <h3 className="mt-3 text-sm font-semibold leading-5">{item.title}</h3>
            <p className="mt-1 line-clamp-2 text-xs leading-5 text-[#AFC1B2]">{item.summary || row.relevance_reason || 'Open to review this update.'}</p>
            <div className="mt-3 flex items-center justify-between gap-2 text-[10px] text-[#819989]"><span className="min-w-0 truncate">{row.farm?.label || 'Your farms'} · {item.source_name}</span><span className="inline-flex shrink-0 items-center gap-1">Details <ChevronRight className="h-3 w-3"/></span></div>
          </button>;
        })}</div>
      </section>
      <p className="px-2 text-center text-[10px] leading-4 text-[#728A79]">Updates are selected from available farm records and connected sources. If a feed is empty, it means no matching update is currently available — not that every risk has been ruled out.</p>
    </div>
  </div>;
}
