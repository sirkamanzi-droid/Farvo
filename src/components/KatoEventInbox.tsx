import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, CloudSun, Loader2, MessageSquare, Send } from 'lucide-react';
import { supabase } from '../lib/supabase';

type InboxEvent = {
  id: string;
  event_type: string;
  occurred_at: string;
  payload: Record<string, unknown> | null;
};

type InboxRow = {
  id: string;
  event_id: string;
  user_id: string;
  farm_id: string;
  read_at: string | null;
  response: string | null;
  responded_at: string | null;
  created_at: string;
  event: InboxEvent | null;
};

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Recently'
    : date.toLocaleDateString('en-UG', { day: 'numeric', month: 'short' });
}

function eventTitle(row: InboxRow) {
  const payload = row.event?.payload || {};
  return payload.trigger_type === 'weekly_farm_briefing'
    ? 'Your farm briefing from Kato'
    : 'A crop-care check-in from Kato';
}

function eventSummary(row: InboxRow) {
  const payload = row.event?.payload || {};
  if (payload.trigger_type === 'weekly_farm_briefing') {
    const farm = payload.farm as Record<string, unknown> | undefined;
    const period = payload.forecast_period as Record<string, unknown> | undefined;
    const crops = Array.isArray(payload.registered_crops) ? payload.registered_crops.length : 0;
    return `A 7-day weather outlook for ${String(farm?.label || 'your farm')} and ${crops} registered crop record${crops === 1 ? '' : 's'} · ${String(period?.start || '')}`;
  }
  const crop = typeof payload.crop_name === 'string' ? payload.crop_name : 'your crop';
  return `Kato would like to know how your ${crop} is doing after the care-plan review date.`;
}

export default function KatoEventInbox({
  userId,
  open,
  onUnreadCountChange,
}: {
  userId: string;
  open: boolean;
  onUnreadCountChange: (count: number) => void;
}) {
  const [rows, setRows] = useState<InboxRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const { data, error: queryError } = await supabase
      .from('farmer_event_inbox')
      .select('id,event_id,user_id,farm_id,read_at,response,responded_at,created_at,event:farm_events!farmer_event_inbox_event_id_fkey(id,event_type,occurred_at,payload)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(30);
    if (queryError) {
      setError('Kato updates could not be loaded. Please try again.');
      setRows([]);
      onUnreadCountChange(0);
    } else {
      const nextRows = (data || []) as unknown as InboxRow[];
      setRows(nextRows);
      onUnreadCountChange(nextRows.filter(row => !row.read_at).length);
    }
    setLoading(false);
  }, [userId, onUnreadCountChange]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const selected = useMemo(
    () => rows.find(row => row.id === selectedId) || null,
    [rows, selectedId],
  );

  const markRead = async (row: InboxRow) => {
    if (row.read_at) return;
    const readAt = new Date().toISOString();
    const { error: updateError } = await supabase
      .from('farmer_event_inbox')
      .update({ read_at: readAt })
      .eq('id', row.id)
      .eq('user_id', userId);
    if (!updateError) {
      setRows(current => current.map(item => item.id === row.id ? { ...item, read_at: readAt } : item));
    }
  };

  const openRow = (row: InboxRow) => {
    setSelectedId(row.id);
    setDraft(row.response || '');
    setError('');
    void markRead(row);
  };

  const submitResponse = async () => {
    if (!selected || !draft.trim() || selected.response) return;
    const response = draft.trim().slice(0, 2000);
    setSaving(true);
    setError('');
    const { error: eventError } = await supabase.from('farm_events').upsert({
      user_id: userId,
      farm_id: selected.farm_id,
      event_type: 'farmer_reply',
      source: 'farmer',
      source_record_type: 'farmer_event_inbox',
      source_record_id: selected.id,
      related_event_id: selected.event_id,
      idempotency_key: `farmer-inbox-reply:${selected.id}`,
      payload: {
        reply_to_event_id: selected.event_id,
        reply_to_event_type: selected.event?.event_type || 'proactive_update',
        response,
        submitted_at: new Date().toISOString(),
      },
    }, { onConflict: 'user_id,idempotency_key', ignoreDuplicates: true });
    if (eventError) {
      setError('Your feedback could not be saved. Please try again.');
      setSaving(false);
      return;
    }
    const respondedAt = new Date().toISOString();
    const { error: updateError } = await supabase
      .from('farmer_event_inbox')
      .update({ response, responded_at: respondedAt, read_at: selected.read_at || respondedAt })
      .eq('id', selected.id)
      .eq('user_id', userId)
      .is('response', null);
    if (updateError) {
      setError('Your reply was recorded, but the update status did not refresh. Reopen this update to check it.');
    } else {
      setRows(current => current.map(row => row.id === selected.id
        ? { ...row, response, responded_at: respondedAt, read_at: row.read_at || respondedAt }
        : row));
      setDraft(response);
    }
    setSaving(false);
  };

  if (!open) return null;

  return (
    <div className="border-b border-[#e6dcc8] bg-[#edf3e9]/65">
      <div className="flex items-center justify-between px-5 pb-2 pt-4">
        <div>
          <h3 className="text-sm font-semibold text-[#1d2d27]">Kato’s farm updates</h3>
          <p className="mt-0.5 text-[11px] text-[#758078]">Briefings and scheduled check-ins for your farm</p>
        </div>
        <button type="button" onClick={() => void load()} aria-label="Refresh Kato updates" className="rounded-lg px-2 py-1 text-xs font-semibold text-[#285b40]">
          {loading ? <Loader2 className="h-4 w-4 animate-spin"/> : 'Refresh'}
        </button>
      </div>

      {error && <p role="alert" className="mx-4 mb-3 rounded-lg bg-[#fff0e9] px-3 py-2 text-xs text-[#8c3e27]">{error}</p>}

      {selected ? (
        <div className="px-4 pb-4">
          <button type="button" onClick={() => { setSelectedId(null); setError(''); }} className="mb-3 text-xs font-semibold text-[#285b40]">← Back to Kato updates</button>
          <div className="rounded-2xl border border-[#d9e2d2] bg-white p-4">
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-[#52705a]">
              {selected.event?.payload?.trigger_type === 'weekly_farm_briefing' ? <CloudSun className="h-4 w-4"/> : <MessageSquare className="h-4 w-4"/>}
              {selected.event?.payload?.trigger_type === 'weekly_farm_briefing' ? 'Weekly farm briefing' : 'Care-plan check-in'}
            </div>
            <h4 className="mt-2 text-base font-semibold text-[#1d2d27]">{eventTitle(selected)}</h4>
            <p className="mt-2 text-xs leading-5 text-[#68756d]">{eventSummary(selected)}</p>
            {selected.event?.payload?.trigger_type === 'weekly_farm_briefing' && (
              <div className="mt-3 rounded-xl bg-[#f7f5ee] p-3 text-xs leading-5 text-[#52645a]">
                <p><strong>Weather source:</strong> {String(selected.event.payload.weather_source || 'Forecast provider')}</p>
                <p><strong>Forecast period:</strong> {String((selected.event.payload.forecast_period as Record<string, unknown> | undefined)?.start || 'Not available')} to {String((selected.event.payload.forecast_period as Record<string, unknown> | undefined)?.end || 'Not available')}</p>
                <p className="mt-1">This is a forecast for the farm’s saved administrative location, not a measurement taken in the field.</p>
              </div>
            )}
            <p className="mt-3 text-[10px] text-[#879188]">Saved {displayDate(selected.created_at)} · Open Kato chat for the full explanation.</p>
            <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('omulimi:open-kato', { detail: { question: selected.event?.payload?.trigger_type === 'weekly_farm_briefing' ? 'Give me my latest weekly farm briefing using the saved weather forecast and registered crop records. Explain one practical action for this week.' : 'I received a crop-care check-in. Ask me what I have observed and use the saved care-plan history.' } }))} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#cbd9c5] bg-[#f7f5ee] px-4 py-3 text-sm font-semibold text-[#285b40]">
              Discuss this with Kato
            </button>
            {selected.response ? (
              <div className="mt-4 rounded-xl bg-[#e7eddf] p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#52705a]">Your feedback saved</p>
                <p className="mt-1 whitespace-pre-line text-sm leading-6 text-[#405648]">{selected.response}</p>
              </div>
            ) : (
              <div className="mt-4">
                <label className="block text-xs font-semibold text-[#43554a]" htmlFor="kato-inbox-response">How is the farm doing?</label>
                <textarea id="kato-inbox-response" value={draft} onChange={event => setDraft(event.target.value)} maxLength={2000} rows={3} placeholder="Tell Kato what you noticed or what happened after the advice…" className="mt-2 w-full resize-y rounded-xl border border-[#d9e2d2] bg-[#fbfaf6] p-3 text-sm text-[#1d2d27] outline-none focus:border-[#789477]"/>
                <button type="button" disabled={!draft.trim() || saving} onClick={() => void submitResponse()} className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#174432] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">
                  {saving ? <Loader2 className="h-4 w-4 animate-spin"/> : <Send className="h-4 w-4"/>}
                  Send feedback to Kato
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="max-h-64 space-y-2 overflow-y-auto px-3 pb-4">
          {loading && rows.length === 0 && <div className="flex items-center justify-center py-6 text-xs text-[#758078]"><Loader2 className="mr-2 h-4 w-4 animate-spin"/>Loading Kato updates…</div>}
          {!loading && rows.length === 0 && <p className="px-2 py-4 text-xs text-[#758078]">No Kato updates yet. When a scheduled briefing or check-in is ready, it will appear here.</p>}
          {rows.map(row => (
            <button key={row.id} type="button" onClick={() => openRow(row)} className="flex w-full items-center gap-3 rounded-xl border border-[#d9e2d2] bg-white px-3 py-3 text-left">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e4eadc] text-[#285b40]">
                {row.event?.payload?.trigger_type === 'weekly_farm_briefing' ? <CloudSun className="h-4 w-4"/> : <MessageSquare className="h-4 w-4"/>}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-[#1d2d27]">{eventTitle(row)}</span>
                <span className="mt-1 block truncate text-[11px] text-[#68756d]">{eventSummary(row)}</span>
                <span className="mt-1 block text-[10px] text-[#879188]">{displayDate(row.created_at)}{row.response ? ' · Feedback sent' : ''}</span>
              </span>
              {!row.read_at && <span className="h-2 w-2 shrink-0 rounded-full bg-[#b65a3c]"/>}
              {row.read_at && <ChevronRight className="h-4 w-4 shrink-0 text-[#879188]"/>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
