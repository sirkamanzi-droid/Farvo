import FormattedResponse from './FormattedResponse';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowUp, Bot, Check, ChevronDown, Clock3, Leaf, Loader2,
  Menu, MessageCircle, MoreHorizontal, Plus, Search, Sprout, Trash2, X
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { recordFarmEvent } from '../lib/farmEvents';
import { District, WeatherData } from '../types';

type Conversation = {
  id: string;
  title: string;
  district_name: string | null;
  crop_name: string | null;
  created_at: string;
  updated_at: string;
};
type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
};

interface KatoChatProps {
  userId: string;
  farmId: string;
  plotId?: string | null;
  district: District;
  cropName: string;
  weatherData: WeatherData | null;
  weatherDistrictName?: string | null;
  initialQuestion?: string | null;
  onInitialQuestionHandled?: () => void;
  farmerName?: string;
}

function timeLabel(value: string) {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function dateLabel(value: string) {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export default function KatoChat({ userId, farmId, plotId, district, cropName, weatherData, weatherDistrictName, initialQuestion, onInitialQuestionHandled, farmerName }: KatoChatProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [onboardingQuestion, setOnboardingQuestion] = useState<{ code: string; prompt: string } | null>(null);
  const [onboardingAnswer, setOnboardingAnswer] = useState('');
  const [onboardingLoading, setOnboardingLoading] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastInitialQuestion = useRef<string | null>(null);
  const activeFarmIdRef = useRef(farmId);
  activeFarmIdRef.current = farmId;
  const onboardingRequestId = useRef(0);

  const loadConversations = useCallback(async () => {
    const { data, error: queryError } = await supabase
      .from('kato_conversations')
      .select('id,title,district_name,crop_name,created_at,updated_at')
      .eq('user_id', userId)
      .eq('farm_id', farmId)
      .order('updated_at', { ascending: false })
      .limit(60);
    if (queryError) throw queryError;
    const rows = (data || []) as Conversation[];
    if (activeFarmIdRef.current === farmId) setConversations(rows);
    return rows;
  }, [userId, farmId]);

  const loadMessages = useCallback(async (conversationId: string) => {
    const { data, error: queryError } = await supabase
      .from('kato_messages')
      .select('id,role,content,created_at')
      .eq('conversation_id', conversationId)
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .limit(250);
    if (queryError) throw queryError;
    if (activeFarmIdRef.current === farmId) setMessages((data || []) as ChatMessage[]);
  }, [userId, farmId]);

  useEffect(() => {
    let cancelled = false;
    setLoadingHistory(true);
    setConversations([]);
    setActiveId(null);
    setMessages([]);
    setError('');
    setSending(false);
    setStreamingText('');
    setInput('');
    (async () => {
      try {
        await loadConversations();
        if (cancelled || activeFarmIdRef.current !== farmId) return;
        // Always open on a fresh chat. Older conversations remain in the menu.
        setActiveId(null);
        setMessages([]);
      } catch (err) {
        if (!cancelled && activeFarmIdRef.current === farmId) setError(err instanceof Error ? err.message : 'Could not load saved chats.');
      } finally {
        if (!cancelled && activeFarmIdRef.current === farmId) setLoadingHistory(false);
      }
    })();
    return () => { cancelled = true; };
  }, [loadConversations, initialQuestion, farmId]);

  const loadOnboardingQuestion = useCallback(async () => {
    const requestId = ++onboardingRequestId.current;
    setOnboardingLoading(true);
    setOnboardingQuestion(null);
    try {
      const { data: profile, error: profileError } = await supabase.from('profiles')
        .select('created_at').eq('id', userId).single();
      if (profileError) throw profileError;
      if (requestId !== onboardingRequestId.current || activeFarmIdRef.current !== farmId) return;
      const createdAt = new Date(profile.created_at).getTime();
      if (!Number.isFinite(createdAt) || Date.now() - createdAt > 7 * 24 * 60 * 60 * 1000) {
        setOnboardingQuestion(null);
        return;
      }
      const { data: events, error: eventError } = await supabase.from('farm_events')
        .select('payload').eq('user_id', userId).eq('farm_id', farmId)
        .eq('event_type', 'questionnaire_answer').order('occurred_at', { ascending: true });
      if (eventError) throw eventError;
      if (requestId !== onboardingRequestId.current || activeFarmIdRef.current !== farmId) return;
      const answered = new Set((events || []).map(item => {
        const payload = item.payload as Record<string, unknown> | null;
        return typeof payload?.question_code === 'string' ? payload.question_code : '';
      }));
      const questions = [
        { code: 'biggest_challenge', prompt: 'What is the biggest challenge you are facing on this farm right now? You can mention pests, weather, money, market access, labour, or something else.' },
        { code: 'selling_habit', prompt: 'After harvest, what do you usually do: sell straight away, store the harvest, or do both?' },
        { code: 'season_baseline', prompt: 'Thinking about last season, approximately how many kilograms did you harvest, and how much income did it bring in Uganda shillings? It is okay to estimate or say you do not know.' },
        { code: 'farming_service', prompt: 'Have you used any farming app or service before? What did you like or dislike about it?' },
      ];
      setOnboardingQuestion(questions.find(question => !answered.has(question.code)) || null);
    } catch (cause) {
      if (requestId !== onboardingRequestId.current || activeFarmIdRef.current !== farmId) return;
      console.warn('Could not load Kato onboarding question:', cause);
      setOnboardingQuestion(null);
    } finally {
      if (requestId === onboardingRequestId.current && activeFarmIdRef.current === farmId) setOnboardingLoading(false);
    }
  }, [farmId, userId]);

  useEffect(() => {
    setOnboardingAnswer('');
    setOnboardingQuestion(null);
    void loadOnboardingQuestion();
  }, [loadOnboardingQuestion, farmId]);

  const skipOnboardingQuestion = async () => {
    if (!onboardingQuestion) return;
    await recordFarmEvent({
      userId, farmId, plotId, eventType: 'questionnaire_answer', source: 'farmer',
      payload: { question_code: onboardingQuestion.code, answer: null, skipped: true },
    });
    setOnboardingAnswer('');
    await loadOnboardingQuestion();
  };

  const sendOnboardingAnswer = async () => {
    if (!onboardingQuestion || !onboardingAnswer.trim() || sending) return;
    const question = onboardingQuestion;
    const answer = onboardingAnswer.trim().slice(0, 1200);
    await recordFarmEvent({
      userId, farmId, eventType: 'questionnaire_answer', source: 'farmer',
      payload: { question_code: question.code, answer, skipped: false },
    });

    if (question.code === 'biggest_challenge') {
      const text = answer.toLowerCase();
      const category = /pest|insect|worm|disease|fungus/.test(text) ? 'pests'
        : /weather|rain|drought|dry|flood|heat/.test(text) ? 'weather'
        : /money|cash|loan|cost|finance/.test(text) ? 'money'
        : /market|buyer|price|sell/.test(text) ? 'market'
        : /labour|labor|worker|people/.test(text) ? 'labour'
        : /don't know|do not know|not sure/.test(text) ? 'unknown' : 'other';
      const { error: updateError } = await supabase.from('farms').update({ biggest_challenge: category }).eq('id', farmId).eq('user_id', userId);
      if (updateError) console.warn('Could not save the challenge category:', updateError);
    } else if (question.code === 'selling_habit') {
      const text = answer.toLowerCase();
      const category = /both|some.*store|store.*some/.test(text) ? 'both'
        : /store|keep|save.*harvest/.test(text) ? 'store'
        : /sell|immediate|straight away|at once/.test(text) ? 'sell_at_once'
        : /don't know|do not know|not sure/.test(text) ? 'unknown' : null;
      if (category) {
        const { error: updateError } = await supabase.from('farms').update({ selling_habit: category }).eq('id', farmId).eq('user_id', userId);
        if (updateError) console.warn('Could not save the selling habit:', updateError);
      }
    } else if (question.code === 'season_baseline') {
      const numbers = answer.match(/[0-9][0-9,]*(?:\.[0-9]+)?/g)?.map(value => Number(value.replace(/,/g, ''))) || [];
      if (numbers.length >= 2) {
        const harvest = /tonne|tonnes|metric ton/i.test(answer) ? numbers[0] * 1000 : numbers[0];
        const income = /million/i.test(answer) ? numbers[1] * 1000000 : numbers[1];
        const { error: updateError } = await supabase.from('farms').update({ last_season_harvest_kg: harvest, last_season_income_ugx: income }).eq('id', farmId).eq('user_id', userId);
        if (updateError) console.warn('Could not save the season baseline:', updateError);
      }
    } else if (question.code === 'farming_service') {
      const { error: updateError } = await supabase.from('farms').update({
        previous_farming_service: answer.slice(0, 200),
        previous_farming_service_feedback: answer,
      }).eq('id', farmId).eq('user_id', userId);
      if (updateError) console.warn('Could not save the previous farming service answer:', updateError);
    }

    setOnboardingAnswer('');
    setOnboardingQuestion(null);
    await sendMessage(undefined, answer, question.prompt);
    await loadOnboardingQuestion();
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  const startNewChat = () => {
    setActiveId(null);
    setMessages([]);
    setInput('');
    setError('');
    setHistoryOpen(false);
  };

  const openConversation = async (conversation: Conversation) => {
    setActiveId(conversation.id);
    setHistoryOpen(false);
    setError('');
    try { await loadMessages(conversation.id); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not open this conversation.'); }
  };

  const sendMessage = async (event?: React.FormEvent, preset?: string, onboardingPrompt?: string) => {
    event?.preventDefault();
    const question = (preset ?? input).trim();
    if (!question || sending) return;
    const requestFarmId = farmId;
    setError('');
    setInput('');
    setSending(true);
    let streamedAnswer = '';

    const now = new Date().toISOString();
    const optimisticUser: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: question, created_at: now };
    const history = [...messages, optimisticUser];
    setMessages(history);

    try {
      let conversationId = activeId;
      if (!conversationId) {
        const title = question.length > 58 ? question.slice(0, 55).trimEnd() + '…' : question;
        const { data: created, error: createError } = await supabase
          .from('kato_conversations')
          .insert({ user_id: userId, farm_id: farmId, title, district_name: district.name, crop_name: cropName })
          .select('id,title,district_name,crop_name,created_at,updated_at')
          .single();
        if (createError) throw createError;
        conversationId = created.id;
        if (activeFarmIdRef.current === requestFarmId) setActiveId(conversationId);
      }

      const { data: savedQuestion, error: saveUserError } = await supabase.from('kato_messages').insert({
        conversation_id: conversationId, user_id: userId, role: 'user', content: question,
      }).select('id').single();
      if (saveUserError) throw saveUserError;
      const farmerReplyEventId = await recordFarmEvent({
        userId, farmId, plotId, eventType: 'farmer_reply', source: 'farmer',
        sourceRecordType: 'kato_messages', sourceRecordId: savedQuestion.id,
        payload: { conversation_id: conversationId, role: 'user', message_length: question.length, crop_name: cropName, district_name: district.name },
      });
      // Do not reload the entire chat list before the AI request. The farmer's
      // message is already safely stored; update the list after the answer arrives.
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) throw new Error('Your session has expired. Please sign in again.');

      setStreamingText('');
      const controller = new AbortController();
      const requestTimeout = window.setTimeout(() => controller.abort(), 30000);
      let response: Response;
      try {
        response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          signal: controller.signal,
          body: JSON.stringify({
            messages: onboardingPrompt
              ? [
                  ...history.slice(-12, -1).map(({ role, content }) => ({ role, content })),
                  { role: 'assistant', content: onboardingPrompt },
                  { role: 'user', content: question },
                ]
              : history.slice(-12).map(({ role, content }) => ({ role, content })),
            farmId,
            plotId,
            districtName: district.name,
            cropName,
            weatherDistrictName: weatherData && weatherDistrictName === district.name ? weatherDistrictName : null,
            weatherContext: weatherData && weatherDistrictName === district.name ? { current: weatherData.current, daily: weatherData.daily.slice(0, 7) } : null,
          }),
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          throw new Error(typeof result.error === 'string' ? result.error : 'Kato is temporarily unavailable. Try again.');
        }
        if (!response.body) throw new Error('Your browser could not receive Kato’s live response. Please try again.');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let answer = '';
        let completed = false;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            const event = JSON.parse(line) as { text?: string; content?: string; done?: boolean; error?: string };
            if (event.error) throw new Error(event.error);
            if (typeof event.text === 'string' && event.text) {
              answer += event.text;
              streamedAnswer = answer;
              if (activeFarmIdRef.current === requestFarmId) setStreamingText(answer);
            }
            if (event.done) completed = true;
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          const event = JSON.parse(buffer) as { text?: string; content?: string; done?: boolean; error?: string };
          if (event.error) throw new Error(event.error);
          if (typeof event.text === 'string' && event.text) {
            answer += event.text;
            streamedAnswer = answer;
            if (activeFarmIdRef.current === requestFarmId) setStreamingText(answer);
          }
          if (event.done) completed = true;
        }
        if (!completed || !answer.trim()) throw new Error('Kato’s response was interrupted. Your question is saved—please retry.');
      } finally {
        window.clearTimeout(requestTimeout);
      }
      const answer = streamedAnswer.trim();

      const { data: savedAnswer, error: saveAnswerError } = await supabase
        .from('kato_messages')
        .insert({ conversation_id: conversationId, user_id: userId, role: 'assistant', content: answer })
        .select('id,role,content,created_at')
        .single();
      if (saveAnswerError) throw saveAnswerError;
      const adviceEventId = await recordFarmEvent({
        userId, farmId, plotId, eventType: 'advice', source: 'kato',
        sourceRecordType: 'kato_messages', sourceRecordId: savedAnswer.id,
        relatedEventId: farmerReplyEventId,
        payload: {
          conversation_id: conversationId, role: 'assistant', crop_name: cropName,
          district_name: district.name, weather_context_included: Boolean(weatherData),
        },
      });
      const weatherQuestion = /weather|rain|rainfall|drought|dry spell|forecast|temperature|wind|spray|spraying|planting window|harvest window/i.test(question);
      if (weatherQuestion && weatherData) {
        await recordFarmEvent({
          userId, farmId, plotId, eventType: 'weather_action', source: 'kato',
          sourceRecordType: 'kato_messages', sourceRecordId: savedAnswer.id,
          relatedEventId: adviceEventId || farmerReplyEventId,
          occurredAt: savedAnswer.created_at,
          payload: {
            conversation_id: conversationId, crop_name: cropName, district_name: district.name,
            weather_snapshot_date: weatherData.current.time,
            temperature_c: weatherData.current.temperature,
            weather_code: weatherData.current.weatherCode,
            rainfall_probability_percent: weatherData.daily[0]?.precipitationProbability ?? null,
            rainfall_mm: weatherData.daily[0]?.precipitation ?? null,
            action_message: answer.slice(0, 900),
          },
        });
      }

      if (activeFarmIdRef.current === requestFarmId) setMessages(prev => [...prev, savedAnswer as ChatMessage]);
      await Promise.all([
        supabase.from('kato_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId),
        loadConversations(),
      ]);
    } catch (err) {
      if (activeFarmIdRef.current === requestFarmId) {
        const timedOut = err instanceof Error && (err.name === 'AbortError' || err.name.toLowerCase().includes('timeout'));
        setStreamingText('');
        setError(timedOut
          ? 'Kato is taking too long to respond. Your question is saved—please try again in a moment.'
          : err instanceof Error ? err.message : 'Kato could not reply. Please try again.');
        // Restore the question in the composer so the farmer can retry or edit it.
        setInput(question);
      }
    } finally {
      if (activeFarmIdRef.current === requestFarmId) {
        setStreamingText('');
        setSending(false);
      }
    }
  };

  useEffect(() => {
    const question = initialQuestion?.trim();
    if (!question) { lastInitialQuestion.current = null; return; }
    if (lastInitialQuestion.current === question) return;
    lastInitialQuestion.current = question;
    if (activeId) {
      startNewChat();
    }
    void sendMessage(undefined, question);
    onInitialQuestionHandled?.();
  }, [initialQuestion]);

  const deleteConversation = async (id: string) => {
    const { error: deleteError } = await supabase.from('kato_conversations').delete().eq('id', id).eq('user_id', userId);
    if (deleteError) { setError('Could not delete this chat. Please try again.'); return; }
    const remaining = conversations.filter(item => item.id !== id);
    setConversations(remaining);
    if (activeId === id) {
      if (remaining[0]) await openConversation(remaining[0]);
      else startNewChat();
    }
  };

  const filteredConversations = useMemo(() => conversations.filter(item => item.title.toLowerCase().includes(search.toLowerCase())), [conversations, search]);

  return (
    <div className="min-h-[calc(100vh-138px)] bg-[#f2ecdf] flex flex-col">
      <header className="sticky top-0 z-20 border-b border-[#ded5c3] bg-[#faf7ef]/95 backdrop-blur px-4 py-2.5">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <button onClick={() => setHistoryOpen(v => !v)} className="rounded-xl p-2.5 text-[#285b40] hover:bg-[#e7eddf]" aria-label="Open chat menu">
            <Menu className="h-5 w-5"/>
          </button>
          <button onClick={startNewChat} className="inline-flex items-center gap-2 rounded-xl bg-[#174432] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#285b40]">
            <Plus className="h-4 w-4"/>New chat
          </button>
        </div>
      </header>

      <div className="relative flex-1 w-full max-w-6xl mx-auto lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-4 lg:p-4">
        {historyOpen && <button className="fixed inset-0 z-30 bg-[#1d2d27]/35 lg:hidden" onClick={() => setHistoryOpen(false)} aria-label="Close history"/>}
        <aside className={`fixed inset-y-0 left-0 z-40 w-[min(84vw,320px)] bg-[#faf7ef] border-r border-[#ded5c3] p-3 transition-transform lg:static lg:z-auto lg:w-auto lg:translate-x-0 lg:rounded-2xl lg:border lg:h-[calc(100vh-190px)] lg:sticky lg:top-20 ${historyOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
          <div className="flex items-center justify-between mb-3 lg:hidden"><span className="font-bold text-sm text-[#1d2d27]">Chat history</span><button onClick={() => setHistoryOpen(false)} className="p-2"><X className="h-4 w-4"/></button></div>
          <button onClick={startNewChat} className="w-full flex items-center justify-center gap-2 rounded-xl border border-[#cdd9c8] bg-[#e7eddf] text-[#174432] py-3 text-xs font-bold"><Plus className="h-4 w-4"/>Start a new conversation</button>
          <div className="relative mt-3 mb-2"><Search className="absolute left-3 top-2.5 h-4 w-4 text-[#879188]"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search your chats" className="w-full rounded-xl border border-[#e6dece] bg-white pl-9 pr-3 py-2.5 text-xs outline-none focus:border-[#719579]"/></div>
          <div className="flex items-center justify-between px-1 py-2"><span className="text-[10px] font-bold uppercase tracking-wider text-[#879188]">Recent conversations</span><span className="text-[10px] text-[#879188]">{filteredConversations.length}</span></div>
          <div className="overflow-y-auto max-h-[calc(100%-125px)] space-y-1">
            {loadingHistory && <div className="flex items-center gap-2 p-3 text-xs text-[#52645a]"><Loader2 className="h-4 w-4 animate-spin"/>Loading saved chats…</div>}
            {!loadingHistory && filteredConversations.length === 0 && <p className="p-3 text-xs leading-relaxed text-[#879188]">Your saved conversations will appear here.</p>}
            {filteredConversations.map(item => <div key={item.id} className={`group flex items-center gap-1 rounded-xl ${activeId===item.id?'bg-[#e7eddf]':'hover:bg-[#f2ecdf]'}`}>
              <button onClick={() => void openConversation(item)} className="flex-1 min-w-0 text-left px-3 py-2.5"><span className="block truncate text-xs font-semibold text-[#1d2d27]">{item.title}</span><span className="block mt-1 text-[9px] text-[#879188]">{dateLabel(item.updated_at)}</span></button>
              <button onClick={() => void deleteConversation(item.id)} aria-label="Delete conversation" className="p-2 mr-1 rounded-lg text-[#879188] hover:text-[#a94d2e] hover:bg-white"><Trash2 className="h-3.5 w-3.5"/></button>
            </div>)}
          </div>
        </aside>

        <section className="min-w-0 flex flex-col min-h-[calc(100vh-138px)] lg:min-h-0 lg:h-[calc(100vh-170px)] lg:rounded-2xl lg:border lg:border-[#ded5c3] lg:bg-[#faf7ef] overflow-hidden">
          <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 space-y-5">
            {onboardingQuestion && !onboardingLoading && <div className="mx-auto mb-5 w-full max-w-3xl rounded-2xl border border-[#d8e2d0] bg-[#e7eddf] p-4">
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-[#285b40]"><Sprout className="h-4 w-4"/>Kato · Getting to know your farm</div>
              <p className="mt-2 text-sm leading-6 text-[#1d2d27]">{onboardingQuestion.prompt}</p>
              <textarea value={onboardingAnswer} onChange={event=>setOnboardingAnswer(event.target.value)} rows={2} maxLength={1200} placeholder="Your answer (or say what you know)…" className="mt-3 w-full rounded-xl border border-[#d8d0c0] bg-white px-3 py-3 text-sm text-[#1d2d27] outline-none focus:border-[#719579]"/>
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={!onboardingAnswer.trim()||sending} onClick={()=>void sendOnboardingAnswer()} className="flex-1 rounded-xl bg-[#174432] px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50">{sending?'Sending…':'Send answer to Kato'}</button>
                <button type="button" disabled={sending} onClick={()=>void skipOnboardingQuestion()} className="rounded-xl border border-[#c6d4c0] bg-white px-3 py-2.5 text-xs font-semibold text-[#52645a]">Skip</button>
              </div>
            </div>}
            {messages.length === 0 && !loadingHistory && <div className="mx-auto flex max-w-xl flex-col items-center px-3 pt-16 text-center sm:pt-24">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e7eddf] text-[#174432]">
                <Sprout className="h-7 w-7"/>
              </div>
              <h2 className="mt-6 text-2xl font-semibold tracking-tight text-[#1d2d27]" style={{fontFamily:'Fraunces, Georgia, serif'}}>
                Hello{farmerName?.trim() ? `, ${farmerName.trim()}` : ''}.
              </h2>
              <p className="mt-2 text-sm text-[#52645a]">How can I help on your farm today?</p>
            </div>}
            {messages.map(message => <div key={message.id} className={`flex gap-3 max-w-3xl ${message.role==='user'?'ml-auto flex-row-reverse':'mr-auto'}`}>
              <div className={`h-8 w-8 rounded-xl shrink-0 flex items-center justify-center ${message.role==='user'?'bg-[#d7a442] text-[#1d2d27]':'bg-[#174432] text-white'}`}>{message.role==='user'?<MessageCircle className="h-4 w-4"/>:<Sprout className="h-4 w-4"/>}</div>
              <div className={`max-w-[88%] sm:max-w-[80%] ${message.role==='user'?'text-right':''}`}>
                <div className={`rounded-2xl px-4 py-3 text-sm leading-7 whitespace-pre-wrap ${message.role==='user'?'bg-[#174432] text-white rounded-tr-sm':'bg-white border border-[#e6dece] text-[#1d2d27] rounded-tl-sm'}`}>{message.role === 'assistant' ? <FormattedResponse content={message.content}/> : message.content}</div>
                <p className="mt-1 px-1 text-[9px] text-[#879188]">{timeLabel(message.created_at)}</p>
              </div>
            </div>)}
            {sending && <div className="flex gap-3 max-w-3xl mr-auto"><div className="h-8 w-8 rounded-xl bg-[#174432] text-white flex items-center justify-center shrink-0"><Sprout className="h-4 w-4"/></div><div className="max-w-[88%] rounded-2xl rounded-tl-sm bg-white border border-[#e6dece] px-4 py-3 text-sm leading-7 text-[#1d2d27] whitespace-pre-wrap">{streamingText ? <FormattedResponse content={streamingText}/> : <span className="inline-flex items-center gap-2 text-xs text-[#52645a]"><Loader2 className="h-4 w-4 animate-spin"/>Kato is thinking…</span>}{streamingText && <span className="inline-block ml-1 h-4 w-1 animate-pulse bg-[#719579] align-middle"/>}</div></div>}
            <div ref={bottomRef}/>
          </div>

          {error && <div className="mx-4 mb-2 rounded-xl border border-[#e8c8b8] bg-[#fff3e9] px-3 py-2 text-xs text-[#8f3e25]">{error}</div>}
          <form onSubmit={e => void sendMessage(e)} className="border-t border-[#e6dece] bg-[#faf7ef] p-3 sm:p-4">
            <div className="max-w-3xl mx-auto flex items-end gap-2 rounded-2xl border border-[#d8d0c0] bg-white p-2 focus-within:border-[#719579] focus-within:ring-2 focus-within:ring-[#e7eddf]">
              <textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => {if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void sendMessage();}}} rows={1} placeholder="Ask Kato anything about your farm…" className="min-h-10 max-h-32 flex-1 resize-y bg-transparent px-2 py-2 text-sm text-[#1d2d27] outline-none placeholder:text-[#9a9f96]" />
              <button type="submit" disabled={!input.trim()||sending} aria-label="Send message" className="h-10 w-10 shrink-0 rounded-xl bg-[#174432] text-white flex items-center justify-center disabled:opacity-40 hover:bg-[#285b40]"><ArrowUp className="h-5 w-5"/></button>
            </div>
            <p className="max-w-3xl mx-auto mt-2 px-1 text-[9px] text-[#879188]">Kato can make mistakes. Check important treatment decisions with a qualified local agricultural adviser.</p>
          </form>
        </section>
      </div>
    </div>
  );
}
