import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { WeatherData } from '../types';
import { AlertCircle, CheckCircle2, Clock3, RefreshCw, Sprout, CircleHelp, Loader2 } from 'lucide-react';

type Priority = {
  id: string;
  urgency: 'now' | 'soon' | 'plan';
  title: string;
  reason: string;
  recommendedAction: string;
  crop: string | null;
  evidence: string[];
  confidence: 'limited' | 'moderate';
};
type SupportUpdate = { requestId: string; status: 'investigating' | 'guidance_sent' | 'resolved'; note: string; updatedAt: string | null };
type DecisionBrief = {
  generatedAt: string;
  headline: string;
  nextStep: string;
  priorities: Priority[];
  evidenceNote: string;
};

const urgencyLabel: Record<Priority['urgency'], string> = {
  now: 'Check today',
  soon: 'Check soon',
  plan: 'When convenient',
};

export default function FarmDecisionPanel({ farmId, weather }: { farmId: string; weather: WeatherData | null }) {
  const [brief, setBrief] = useState<DecisionBrief | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [responseSaving, setResponseSaving] = useState('');
  const [responseMessage, setResponseMessage] = useState('');
  const [supportUpdates, setSupportUpdates] = useState<SupportUpdate[]>([]);

  const loadBrief = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (sessionError || !token) throw new Error('Please sign in again to load your farm priorities.');
      const response = await fetch('/api/farm-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ farmId, weather }),
        cache: 'no-store',
        signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Farm priorities could not be loaded.');
      if (!result.decisionBrief || !Array.isArray(result.decisionBrief.priorities)) {
        throw new Error('The farm decision service returned an incomplete response.');
      }
      setBrief(result.decisionBrief as DecisionBrief);
      setSupportUpdates(Array.isArray(result.supportUpdates) ? result.supportUpdates as SupportUpdate[] : []);
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') return;
      setError(cause instanceof Error ? cause.message : 'Farm priorities could not be loaded.');
      setBrief(null);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [farmId, weather]);

  useEffect(() => {
    const controller = new AbortController();
    void loadBrief(controller.signal);
    return () => controller.abort();
  }, [loadBrief]);

  const respondToPriority = async (priority: Priority, action: 'handled' | 'needs_help') => {
    if (responseSaving) return;
    setResponseSaving(priority.id);
    setResponseMessage('');
    setError('');
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      const session = data.session;
      if (sessionError || !session?.user?.id) throw new Error('Please sign in again before updating a priority.');
      const occurredAt = new Date().toISOString();
      const { error: saveError } = await supabase.from('farm_events').insert({
        user_id: session.user.id,
        farm_id: farmId,
        event_type: 'follow_up',
        source: 'farmer',
        occurred_at: occurredAt,
        payload: {
          kind: 'farm_decision_response',
          priority_id: priority.id,
          priority_title: priority.title,
          crop: priority.crop,
          action,
        },
        idempotency_key: `farm-decision-${priority.id}-${action}-${Date.now()}`,
      });
      if (saveError) throw new Error('Could not save your update. Please try again.');
      setResponseMessage(action === 'handled'
        ? 'Marked as handled. Your priorities are updating.'
        : 'Help requested. This has been added to your farm follow-up.');
      await loadBrief();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your update.');
    } finally {
      setResponseSaving('');
    }
  };

  return (
    <section className="mb-7">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sprout className="h-4 w-4 text-[#285b40]" />
            <h2 className="text-xl font-semibold text-[#1d2d27]">Your farm decisions</h2>
          </div>
          <p className="mt-1 text-xs text-[#78857b]">The most useful next steps from your saved farm evidence</p>
        </div>
        <button type="button" onClick={() => void loadBrief()} disabled={loading} aria-label="Refresh farm priorities" className="rounded-full border border-[#ded8c9] bg-[#faf7ef] p-2 text-[#52645a] disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-5">
          <div className="h-3 w-2/3 animate-pulse rounded bg-[#e8e2d5]" />
          <div className="mt-3 h-3 w-full animate-pulse rounded bg-[#eee9df]" />
          <div className="mt-2 h-3 w-4/5 animate-pulse rounded bg-[#eee9df]" />
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
          <div className="flex items-start gap-2 text-xs text-[#66746b]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#9a553b]" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => void loadBrief()} className="mt-3 rounded-xl bg-[#174432] px-3 py-2 text-xs font-semibold text-white">Try again</button>
        </div>
      ) : brief ? (
        <div className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
          <div className="flex items-start gap-2">
            {brief.priorities.some(item => item.urgency === 'now')
              ? <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-[#9a6530]" />
              : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#285b40]" />}
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#1d2d27]">{brief.headline}</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#52645a]">{brief.nextStep}</p>
            </div>
          </div>
          {brief.priorities.length ? (
            <ol className="mt-4 space-y-3">
              {brief.priorities.slice(0, 3).map((item, index) => (
                <li key={item.id} className="border-t border-[#e7dfd0] pt-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#e7eddf] text-[10px] font-bold text-[#285b40]">{index + 1}</span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold leading-relaxed text-[#1d2d27]">{item.title}</p>
                        {item.crop && <p className="mt-0.5 text-[10px] text-[#78857b]">{item.crop}</p>}
                      </div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-semibold ${item.urgency === 'now' ? 'bg-[#f5ebd2] text-[#8b6531]' : item.urgency === 'soon' ? 'bg-[#e8eee5] text-[#285b40]' : 'bg-[#eeeae1] text-[#716b5e]'}`}>{urgencyLabel[item.urgency]}</span>
                  </div>
                  <p className="ml-7 mt-1.5 text-[11px] leading-relaxed text-[#66746b]">{item.reason}</p>
                  <p className="ml-7 mt-1.5 text-[11px] leading-relaxed text-[#42584a]"><span className="font-semibold">Next:</span> {item.recommendedAction}</p>
                  {item.evidence[0] && <p className="ml-7 mt-1 text-[10px] text-[#899188]">Evidence: {item.evidence[0]}</p>}
                  <div className="ml-7 mt-3 flex flex-wrap items-center gap-2">
                    <button type="button" disabled={!!responseSaving || loading} onClick={() => void respondToPriority(item, 'handled')} className="inline-flex items-center gap-1.5 rounded-lg bg-[#174432] px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-50">
                      {responseSaving === item.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                      Mark handled
                    </button>
                    <button type="button" disabled={!!responseSaving || loading} onClick={() => void respondToPriority(item, 'needs_help')} className="inline-flex items-center gap-1.5 rounded-lg border border-[#e2d3b5] bg-white px-3 py-2 text-[10px] font-semibold text-[#8b6531] disabled:opacity-50">
                      <CircleHelp className="h-3 w-3" /> Need help
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 flex items-start gap-2 border-t border-[#e7dfd0] pt-3 text-xs leading-relaxed text-[#52645a]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#285b40]" />
              No high-priority action is identified from the information currently saved. Keep checking crops and updating farm records.
            </p>
          )}
          {responseMessage && <p role="status" className="mt-3 text-[11px] font-medium text-[#285b40]">{responseMessage}</p>}
          {supportUpdates.length > 0 && <div className="mt-4 border-t border-[#e7dfd0] pt-3">
            <h4 className="text-xs font-semibold text-[#1d2d27]">Your support updates</h4>
            <div className="mt-2 space-y-2">{supportUpdates.map(update => <div key={update.requestId} className="rounded-xl border border-[#e2dccf] bg-white/70 p-3">
              <p className="text-[11px] font-semibold text-[#285b40]">{update.status === 'investigating' ? 'Your request is being reviewed' : update.status === 'guidance_sent' ? 'Guidance has been sent' : 'Your support request is resolved'}</p>
              {update.note && <p className="mt-1 text-[11px] leading-relaxed text-[#52645a]">{update.note}</p>}
              {update.updatedAt && <p className="mt-1 text-[10px] text-[#899188]">{new Date(update.updatedAt).toLocaleString('en-UG')}</p>}
            </div>)}</div>
          </div>}
          <p className="mt-4 border-t border-[#e7dfd0] pt-3 text-[10px] leading-relaxed text-[#899188]">{brief.evidenceNote}</p>
        </div>
      ) : null}
    </section>
  );
}
