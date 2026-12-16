import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Loader2, MapPin, ShieldCheck, RefreshCw, ChevronRight } from 'lucide-react';
import { supabase } from '../lib/supabase';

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
const LABELS: Record<IntelligenceItem['category'], string> = {
  threat: 'Risk', news: 'Briefing', opportunity: 'Opportunity',
  market: 'Market', research: 'Research', environment: 'Environment',
};
const TONES: Record<IntelligenceItem['category'], string> = {
  threat: 'text-[#E58D7E]', news: 'text-[#A9C4D9]', opportunity: 'text-[#D0CA83]',
  market: 'text-[#E1BD78]', research: 'text-[#C2A9DD]', environment: 'text-[#9DD0C6]',
};
function dateLabel(value: string | null | undefined) {
  if (!value) return 'Not provided';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not provided' : date.toLocaleDateString('en-UG', { day: 'numeric', month: 'short', year: 'numeric' });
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

  const loadNotifications = useCallback(async () => {
    setLoading(true); setError(null);
    const { data, error: queryError } = await supabase.from('farmer_notifications')
      .select('id,read_at,created_at,relevance_reason,item:agri_intelligence_items!farmer_notifications_item_id_fkey(id,title,summary,canonical_url,category,geography_scope,region,district,affected_crops,affected_livestock,published_at,source_name,verification_status,confidence,expires_at),farm:farms!farmer_notifications_farm_id_fkey(label,district_name,village,parish,subcounty)')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
    if (queryError) { setError('Updates could not be loaded.'); setRows([]); }
    else setRows((data || []) as unknown as NotificationRow[]);
    setLoading(false);
  }, [userId]);

  useEffect(() => { void loadNotifications(); }, [loadNotifications]);
  const selected = rows.find(row => row.id === selectedId) || null;
  const markRead = async (row: NotificationRow) => {
    if (row.read_at) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await supabase.from('farmer_notifications').update({ read_at: readAt }).eq('id', row.id).eq('user_id', userId);
    if (!updateError) setRows(current => current.map(item => item.id === row.id ? { ...item, read_at: readAt } : item));
  };
  const openRow = (row: NotificationRow) => { setSelectedId(row.id); void markRead(row); };
  const shell = 'min-h-[calc(100dvh-150px)] bg-[#0E2319] px-5 pb-28 pt-7 text-white sm:px-7';

  if (selected?.item) {
    const item = selected.item;
    return <div className={shell}><article className="mx-auto max-w-2xl">
      <button type="button" onClick={() => setSelectedId(null)} className="mb-7 inline-flex items-center gap-2 text-xs font-semibold text-[#A3B899] hover:text-white"><ArrowLeft className="h-4 w-4"/> Updates</button>
      <p className={'text-[11px] font-bold uppercase tracking-[.16em] ' + TONES[item.category]}>{LABELS[item.category]} <span className="px-2 text-[#607566]">·</span>{ageLabel(selected.created_at)}</p>
      <h1 className="mt-3 max-w-xl text-[30px] font-semibold leading-[1.12] tracking-[-.04em] sm:text-[36px]">{item.title}</h1>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-[#A3B899]"><span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5"/>{item.geography_scope === 'national' ? 'Uganda · National' : [item.region, item.district].filter(Boolean).join(' · ') || 'Coverage not specified'}</span>{selected.farm?.label && <span>{selected.farm.label}</span>}</div>
      <div className="my-6 h-px bg-white/10"/>
      <p className="whitespace-pre-line text-[15px] leading-[1.85] text-[#D5E2D8]">{item.summary || 'No further details were provided.'}</p>
      {selected.relevance_reason && <p className="mt-6 border-l-2 border-[#719579] pl-3 text-sm leading-6 text-[#C9D9CC]">{selected.relevance_reason}</p>}
      <section className="mt-8 border-y border-white/10 py-4">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs">
          <div><dt className="text-[#819989]">Source</dt><dd className="mt-1 text-[#E5EEE7]">{item.source_name}</dd></div>
          <div><dt className="text-[#819989]">Published</dt><dd className="mt-1 text-[#E5EEE7]">{dateLabel(item.published_at)}</dd></div>
          <div><dt className="text-[#819989]">Verification</dt><dd className="mt-1 flex items-center gap-1.5 text-[#E5EEE7]">{item.verification_status.replace('_', ' ')} {item.verification_status === 'verified' && <ShieldCheck className="h-3.5 w-3.5 text-[#70C989] />}</dd></div>
          {item.affected_crops?.length > 0 && <div><dt className="text-[#819989]">Crops</dt><dd className="mt-1 text-[#E5EEE7]">{item.affected_crops.join(', ')}</dd></div>}
          {item.affected_livestock?.length > 0 && <div><dt className="text-[#819989]">Livestock</dt><dd className="mt-1 text-[#E5EEE7]">{item.affected_livestock.join(', ')}</dd></div>}
          {item.expires_at && <div><dt className="text-[#819989]">Valid until</dt><dd className="mt-1 text-[#E5EEE7]">{dateLabel(item.expires_at)}</dd></div>}
        </dl>
      </section>
      {item.canonical_url && <a href={item.canonical_url} target="_blank" rel="noopener noreferrer" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#9DD6A7] hover:text-white">Original source <ExternalLink className="h-4 w-4"/></a>}
    </article></div>;
  }

  const visibleRows = rows.filter(row => row.item);
  return <div className={shell}><div className="mx-auto max-w-3xl">
    <header className="flex items-center justify-between border-b border-white/10 pb-5">
      <h1 className="text-[34px] font-semibold leading-none tracking-[-.05em] sm:text-[40px]">Updates<span className="text-[#719579]">.</span></h1>
      <button type="button" onClick={() => void loadNotifications()} aria-label="Refresh updates" className="p-2 text-[#A3B899] hover:text-white">{loading ? <Loader2 className="h-4 w-4 animate-spin"/> : <RefreshCw className="h-4 w-4"/>}</button>
    </header>
    {error && <div role="alert" className="mt-5 border-l-2 border-[#E58D7E] py-2 pl-3 text-xs text-[#E6B5AA]">{error}<button type="button" onClick={() => void loadNotifications()} className="ml-2 underline">Retry</button></div>}
    {loading && rows.length === 0 && <div className="flex items-center justify-center py-12 text-xs text-[#9FB2A4]"><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Loading…</div>}
    {!loading && !error && visibleRows.length === 0 && <p className="py-12 text-center text-sm text-[#A3B899]">No updates yet.</p>}
    <div>{visibleRows.map(row => {
      const item = row.item!;
      return <button key={row.id} type="button" onClick={() => openRow(row)} className="group block w-full border-b border-white/[.09] py-5 text-left">
        <div className="flex items-center gap-2 text-[10px] uppercase tracking-[.13em]"><span className={'font-bold ' + TONES[item.category]}>{LABELS[item.category]}</span>{!row.read_at && <span className="h-1.5 w-1.5 rounded-full bg-[#9DD6A7]"/>}<span className="ml-auto normal-case tracking-normal text-[#819989]">{ageLabel(row.created_at)}</span></div>
        <div className="mt-2 flex items-start justify-between gap-4"><h2 className="max-w-2xl text-[15px] font-semibold leading-6 tracking-[-.015em] text-[#EAF1EB]">{item.title}</h2><ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#718A79] transition-transform group-hover:translate-x-1"/></div>
        {item.summary && <p className="mt-1 line-clamp-2 max-w-2xl text-xs leading-5 text-[#AFC1B2]">{item.summary}</p>}
        <div className="mt-2 text-[10px] text-[#819989]">{row.farm?.label || item.district || item.source_name}</div>
      </button>;
    })}</div>
  </div></div>;
}
