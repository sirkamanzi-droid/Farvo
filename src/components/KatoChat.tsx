import FormattedResponse from './FormattedResponse';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, Check, ChevronDown, CloudSun, FlaskConical, Leaf,
  Loader2, Menu, MessageCircle, Mic, MoreHorizontal, PanelLeftClose,
  PanelLeftOpen, Plus, Search, Send, Sprout, Trash2, TrendingUp, X
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { recordFarmEvent } from '../lib/farmEvents';
import { District, Farm, WeatherData } from '../types';

type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

const TOPIC_MODES = [
  { id: 'crop', label: 'Crop health', placeholder: 'Ask Kato about crop health…', Icon: Sprout },
  { id: 'weather', label: 'Weather', placeholder: 'Ask Kato about your farm weather…', Icon: CloudSun },
  { id: 'soil', label: 'Soil', placeholder: 'Ask Kato about your soil…', Icon: FlaskConical },
  { id: 'market', label: 'Markets', placeholder: 'Ask Kato about prices and opportunities…', Icon: TrendingUp },
] as const;

function KatoBotanicalOrb({ compact = false }: { compact?: boolean }) {
  return <div className={compact ? 'relative flex h-10 w-10 shrink-0 items-center justify-center' : 'relative flex h-40 w-40 items-center justify-center'}>
    <span className="absolute inset-[8%] rounded-full border border-[#4ADE80]/25 kato-pulse-ring"/>
    <span className="absolute inset-[19%] rounded-full border border-[#A3B899]/20" style={{ animation: 'katoPulseRing 4.5s ease-out infinite 1.1s' }}/>
    <span className="absolute inset-[29%] rounded-full bg-[#1D4930]/65 blur-xl"/>
    <img src="/kato-mascot.png" alt="Kato agricultural companion" className={compact ? 'relative z-10 h-9 w-9 object-contain' : 'relative z-10 h-[82%] w-[82%] object-contain kato-float'}/>
  </div>;
}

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
  farms: Farm[];
  activeFarm: Farm;
  onSelectFarm: (farm: Farm) => void;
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

export default function KatoChat({ userId, farmId, plotId, district, cropName, weatherData, weatherDistrictName, initialQuestion, onInitialQuestionHandled, farmerName, farms, activeFarm, onSelectFarm }: KatoChatProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState<'en' | 'lg'>('en');
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [topicMode, setTopicMode] = useState<string | null>(null);
  const [leafAttached, setLeafAttached] = useState(false);
  const speechRecognitionRef = useRef<BrowserSpeechRecognition | null>(null);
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
  }, [loadConversations, farmId]);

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
    setTopicMode(null);
    setLeafAttached(false);
    setMobileMenuOpen(false);
  };

  const openConversation = async (conversation: Conversation) => {
    setActiveId(conversation.id);
    setMobileMenuOpen(false);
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
                  ...history.slice(-8, -1).map(({ role, content }) => ({ role, content })),
                  { role: 'assistant', content: onboardingPrompt },
                  { role: 'user', content: question },
                ]
              : history.slice(-8).map(({ role, content }) => ({ role, content })),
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

  const activeTopic = TOPIC_MODES.find(mode => mode.id === topicMode);
  const switchFarm = () => {
    const choices = farms.slice(0, 2);
    if (choices.length < 2) return;
    onSelectFarm(choices.find(item => item.id !== activeFarm.id) || choices[0]);
    setMobileMenuOpen(false);
  };
  const closeVoice = () => {
    speechRecognitionRef.current?.stop();
    speechRecognitionRef.current = null;
    setVoiceListening(false);
    setVoiceOpen(false);
    setVoiceError('');
  };
  const startVoiceListening = () => {
    setVoiceError('');
    const speechWindow = window as Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError('Voice recognition is not available in this browser. You can still use the sample question or type your message.');
      return;
    }
    try {
      speechRecognitionRef.current?.stop();
      const recognition = new Recognition();
      recognition.lang = voiceLanguage === 'en' ? 'en-US' : 'lg-UG';
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = event => {
        const transcript = Array.from(event.results).map(result => result[0]?.transcript || '').join(' ').trim();
        if (transcript) setInput(transcript);
        setVoiceListening(false);
      };
      recognition.onerror = () => {
        setVoiceError('Kato could not access voice input. Check microphone permission or type your message instead.');
        setVoiceListening(false);
      };
      recognition.onend = () => setVoiceListening(false);
      speechRecognitionRef.current = recognition;
      setVoiceListening(true);
      recognition.start();
    } catch {
      setVoiceListening(false);
      setVoiceError('Voice input could not start. Please try again or type your message.');
    }
  };
  const sendVoiceSample = () => {
    const sample = voiceLanguage === 'en' ? 'What should I focus on doing on my farm today?' : 'Leero nkole ki ku nnimiro yange?';
    closeVoice();
    void sendMessage(undefined, sample);
  };

  const renderSidebarContent = (mobile: boolean, collapsed: boolean) => (
    <div className="flex h-full min-h-0 flex-col">
      <div className={'flex h-[72px] shrink-0 items-center border-b border-white/[0.07] ' + (collapsed ? 'justify-center px-2' : 'justify-between px-5')}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1D4930] text-[#4ADE80]"><Sprout className="h-5 w-5"/></span>
          {!collapsed && <div className="min-w-0"><p className="text-[17px] font-bold tracking-[-0.04em] text-white">Omulimi</p><p className="text-[9px] text-[#8FA895]">One intelligence. Every farmer.</p></div>}
        </div>
        {mobile
          ? <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close menu" className="rounded-lg p-2 text-[#A3B899] hover:bg-white/[0.06]"><X className="h-5 w-5"/></button>
          : <button type="button" onClick={() => setSidebarCollapsed(value => !value)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} className="rounded-lg p-2 text-[#A3B899] hover:bg-white/[0.06]">{collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]"/> : <PanelLeftClose className="h-[18px] w-[18px]"/>}</button>}
      </div>
      <div className={'shrink-0 ' + (collapsed ? 'p-3' : 'px-4 pb-4 pt-4')}>
        <button type="button" onClick={startNewChat} title={collapsed ? 'New chat' : undefined} className={'flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#34A853] font-semibold text-[#082012] transition hover:bg-[#4ADE80] ' + (collapsed ? '' : 'px-4 text-[13px]')}>
          <Plus className="h-[18px] w-[18px] shrink-0"/>{!collapsed && 'New Chat'}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        {!collapsed && <div className="flex items-center justify-between px-5 pb-2"><span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#78927F]">Past chats</span><span className="text-[10px] tabular-nums text-[#78927F]">{filteredConversations.length}</span></div>}
        {!collapsed && <div className="relative mx-4 mb-2"><Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78927F]"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search past chats" className="h-9 w-full rounded-lg border border-white/[0.07] bg-[#10251A] pl-9 pr-3 text-[11px] text-white outline-none placeholder:text-[#78927F] focus:border-[#34A853]/50"/></div>}
        <div className={'min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3 ' + (collapsed ? 'px-2' : 'px-3')}>
          {loadingHistory && <div className={'flex items-center gap-2 py-3 text-[11px] text-[#A3B899] ' + (collapsed ? 'justify-center' : 'px-2')}><Loader2 className="h-4 w-4 animate-spin"/>{!collapsed && 'Loading past chats…'}</div>}
          {!loadingHistory && filteredConversations.length === 0 && !collapsed && <p className="px-2 py-4 text-[11px] leading-5 text-[#78927F]">Your previous conversations will appear here.</p>}
          {filteredConversations.map(item => <div key={item.id} className={'group mb-1 flex items-center rounded-xl transition ' + (activeId === item.id ? 'bg-[#1B3B29] text-white' : 'text-[#A3B899] hover:bg-white/[0.045]') + (collapsed ? ' justify-center' : '')}>
            <button type="button" title={collapsed ? item.title : undefined} onClick={() => void openConversation(item)} className={'flex min-w-0 flex-1 items-center gap-2.5 text-left ' + (collapsed ? 'justify-center p-3' : 'px-3 py-3')}>
              <MessageCircle className={'h-4 w-4 shrink-0 ' + (activeId === item.id ? 'text-[#4ADE80]' : 'text-[#78927F]')}/>
              {!collapsed && <span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-medium">{item.title}</span><span className="mt-1 block text-[9px] text-[#78927F]">{dateLabel(item.updated_at)}</span></span>}
            </button>
            {!collapsed && <button type="button" onClick={() => void deleteConversation(item.id)} aria-label="Delete conversation" className="mr-1 rounded-lg p-2 text-[#78927F] opacity-0 transition hover:bg-white/[0.06] hover:text-[#E07A6C] group-hover:opacity-100 focus:opacity-100"><MoreHorizontal className="h-4 w-4"/></button>}
          </div>)}
        </div>
      </div>
      <div className={'shrink-0 border-t border-white/[0.07] ' + (collapsed ? 'p-2' : 'p-3')}>
        <div className={'rounded-xl border border-white/[0.08] bg-[#142F22] ' + (collapsed ? 'p-2' : 'p-3')}>
          <div className={'flex items-center ' + (collapsed ? 'flex-col gap-2' : 'gap-2.5')}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#234B32] text-[#4ADE80]"><Sprout className="h-[18px] w-[18px]"/></span>
            {!collapsed && <div className="min-w-0 flex-1"><p className="truncate text-[11px] font-semibold text-white">{activeFarm.label || 'My farm'}</p><p className="mt-0.5 truncate text-[9px] text-[#A3B899]">{activeFarm.subcounty ? activeFarm.subcounty + ', ' : ''}{activeFarm.district.name}</p><p className="mt-1 truncate text-[9px] text-[#78927F]">{activeFarm.crop || 'Registered farm'}</p></div>}
            <button type="button" onClick={switchFarm} disabled={farms.length < 2} title={farms.length < 2 ? 'Add another farm to switch' : 'Switch farm'} className={'shrink-0 rounded-lg border border-white/[0.12] text-[10px] font-semibold text-[#DCE9DF] transition hover:border-[#4ADE80]/50 hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-35 ' + (collapsed ? 'h-8 w-8' : 'px-3 py-2')}>
              {collapsed ? <ChevronDown className="mx-auto h-4 w-4"/> : 'Switch'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative flex h-[100dvh] min-h-[560px] w-full overflow-hidden bg-[#0E2319] text-white">
      <style>{'@keyframes katoFloat{0%,100%{transform:translate3d(0,0,0)}50%{transform:translate3d(0,-8px,0)}}@keyframes katoPulseRing{0%{transform:scale(.88);opacity:.55}80%,100%{transform:scale(1.18);opacity:0}}@keyframes katoFadeUp{from{opacity:0;transform:translate3d(0,12px,0)}to{opacity:1;transform:translate3d(0,0,0)}}@keyframes katoDotBounce{0%,80%,100%{transform:translate3d(0,0,0);opacity:.45}40%{transform:translate3d(0,-5px,0);opacity:1}}@keyframes voiceRipple{0%{transform:scale(.82);opacity:.5}100%{transform:scale(1.35);opacity:0}}.kato-float{animation:katoFloat 5s ease-in-out infinite;will-change:transform}.kato-pulse-ring{animation:katoPulseRing 4.5s ease-out infinite;will-change:transform,opacity}.kato-fade-up{animation:katoFadeUp .35s ease-out both}.kato-dot-bounce{animation:katoDotBounce 1.2s ease-in-out infinite;will-change:transform,opacity}.voice-ripple{animation:voiceRipple 2.2s ease-out infinite;will-change:transform,opacity}'} </style>
      <aside className={'hidden h-full shrink-0 flex-col border-r border-white/[0.07] bg-[#10251A] transition-[width] duration-300 ease-in-out md:flex ' + (sidebarCollapsed ? 'w-[74px]' : 'w-[260px]')}>
        {renderSidebarContent(false, sidebarCollapsed)}
      </aside>
      {mobileMenuOpen && <div className="fixed inset-0 z-[80] bg-black/60 md:hidden" onClick={() => setMobileMenuOpen(false)}>
        <aside className="h-full w-[min(86vw,310px)] border-r border-white/[0.08] bg-[#10251A] shadow-2xl" onClick={event => event.stopPropagation()}>
          {renderSidebarContent(true, false)}
        </aside>
      </div>}
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#0E2319]">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-70" style={{ backgroundImage: 'radial-gradient(rgba(163,184,153,.16) .7px, transparent .7px)', backgroundSize: '19px 19px', maskImage: 'radial-gradient(ellipse at center, black 0%, transparent 82%)', WebkitMaskImage: 'radial-gradient(ellipse at center, black 0%, transparent 82%)' }}/>
        <header className="relative z-20 flex h-[72px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#0E2319]/80 px-3 backdrop-blur-md sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button type="button" onClick={() => setMobileMenuOpen(true)} aria-label="Open chat menu" className="rounded-lg p-2 text-[#C6D8CA] hover:bg-white/[0.06] md:hidden"><Menu className="h-5 w-5"/></button>
            <div className="inline-flex h-9 items-center gap-2 rounded-full border border-[#4ADE80]/20 bg-[#153124] px-3.5"><KatoBotanicalOrb compact/><span className="text-[12px] font-semibold tracking-wide text-white">Kato</span><span className="h-1.5 w-1.5 rounded-full bg-[#4ADE80]"/></div>
          </div>
          <div className="ml-3 flex min-w-0 items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.045] py-1.5 pl-2 pr-3"><span className="relative h-2 w-2 shrink-0 rounded-full bg-[#34A853]"><span className="absolute inset-0 animate-ping rounded-full bg-[#34A853]/60"/></span><span className="max-w-[35vw] truncate text-[10px] font-semibold text-[#DCE9DF] sm:max-w-[220px] sm:text-[11px]">{farmerName?.trim() || 'Farmer'}</span></div>
        </header>
        <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-7 pt-7 sm:px-7 lg:px-10">
            <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5">
              {messages.length === 0 && !loadingHistory && <div className="flex min-h-[min(65vh,620px)] flex-col items-center justify-center py-8 text-center kato-fade-up">
                <KatoBotanicalOrb/>
                <p className="mt-5 text-[10px] font-bold uppercase tracking-[0.22em] text-[#4ADE80]">Your farm companion</p>
                <h1 className="mt-3 text-[clamp(25px,4vw,36px)] font-semibold tracking-[-0.045em] text-white">Hello{farmerName?.trim() ? ', ' + farmerName.trim().split(' ')[0] : ', farmer'}.</h1>
                <p className="mt-3 max-w-md text-[13px] leading-6 text-[#A3B899]">I'm here to help you understand your farm and decide what to do next.</p>
                {onboardingQuestion && !onboardingLoading && <section className="mt-6 w-full max-w-[620px] rounded-2xl border border-[#4ADE80]/20 bg-[#153124] p-4 text-left">
                  <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#4ADE80]"><Sprout className="h-4 w-4"/>Getting to know your farm</div>
                  <p className="mt-2 text-[12px] leading-6 text-[#E6F2EA]">{onboardingQuestion.prompt}</p>
                  <textarea value={onboardingAnswer} onChange={event => setOnboardingAnswer(event.target.value)} rows={2} maxLength={1200} placeholder="Your answer (or say what you know)…" className="mt-3 w-full rounded-xl border border-white/[0.10] bg-[#0E2319] px-3 py-3 text-[11px] leading-5 text-white outline-none placeholder:text-[#78927F] focus:border-[#4ADE80]/50"/>
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={!onboardingAnswer.trim() || sending} onClick={() => void sendOnboardingAnswer()} className="flex-1 rounded-xl bg-[#34A853] px-3 py-2.5 text-[10px] font-bold text-[#082012] disabled:opacity-40">{sending ? 'Sending…' : 'Send answer to Kato'}</button>
                    <button type="button" disabled={sending} onClick={() => void skipOnboardingQuestion()} className="rounded-xl border border-white/[0.12] px-3 py-2.5 text-[10px] font-semibold text-[#A3B899] disabled:opacity-40">Skip</button>
                  </div>
                </section>}
                <div className="mt-8 grid w-full max-w-[620px] gap-2 sm:grid-cols-2">
                  {['What should I focus on doing on my farm today?','Help me understand how my crops are doing.','Is the weather suitable for farm activities?','I have noticed a problem with one of my crops.'].map((suggestion,index) => <button key={suggestion} type="button" onClick={() => setInput(suggestion)} className="flex min-h-[54px] items-center justify-between gap-3 rounded-xl border border-white/[0.09] bg-[#142F22]/85 px-4 py-3 text-left text-[11px] leading-5 text-[#DCE9DF] transition hover:border-[#4ADE80]/35 hover:bg-[#183927]"><span>{suggestion}</span><ArrowUp className="h-4 w-4 shrink-0 rotate-45 text-[#4ADE80]"/></button>)}
                </div>
              </div>}
              {messages.map(message => <div key={message.id} className={'flex w-full gap-3 kato-fade-up ' + (message.role === 'user' ? 'justify-end' : 'justify-start')}>
                {message.role === 'assistant' && <KatoBotanicalOrb compact/>}
                <div className={'min-w-0 ' + (message.role === 'user' ? 'max-w-[88%] sm:max-w-[76%]' : 'max-w-[92%] flex-1 sm:max-w-[82%]')}>
                  {message.role === 'assistant' && <div className="mb-2 flex items-center gap-2 px-1"><span className="text-[10px] font-bold tracking-wide text-[#4ADE80]">KATO</span><span className="h-1 w-1 rounded-full bg-[#78927F]"/><span className="text-[9px] text-[#78927F]">Farm intelligence</span></div>}
                  <div className={message.role === 'user' ? 'rounded-[19px] rounded-tr-[5px] border border-[#3E9E54]/25 bg-[#1E5631] px-4 py-3 text-[12px] leading-6 text-white' : 'rounded-[19px] rounded-tl-[5px] border border-white/[0.09] bg-[#153124]/95 px-4 py-4 text-[12px] leading-6 text-[#E6F2EA]'}>
                    {message.role === 'assistant' ? <FormattedResponse content={message.content}/> : message.content}
                  </div>
                  <p className={'mt-1.5 px-1 text-[9px] text-[#78927F] ' + (message.role === 'user' ? 'text-right' : '')}>{timeLabel(message.created_at)}</p>
                </div>
              </div>)}
              {sending && <div className="flex w-full items-start gap-3 kato-fade-up"><KatoBotanicalOrb compact/><div className="min-w-0 max-w-[92%] flex-1"><div className="mb-2 px-1 text-[10px] font-bold tracking-wide text-[#4ADE80]">KATO</div><div className="rounded-[19px] rounded-tl-[5px] border border-white/[0.09] bg-[#153124]/95 px-4 py-4 text-[12px] leading-6 text-[#E6F2EA]">{streamingText ? <FormattedResponse content={streamingText}/> : <div className="flex items-center gap-1.5 py-1" aria-label="Kato is thinking"><span className="h-1.5 w-1.5 rounded-full bg-[#4ADE80] kato-dot-bounce"/><span className="h-1.5 w-1.5 rounded-full bg-[#4ADE80] kato-dot-bounce" style={{ animationDelay: '.16s' }}/><span className="h-1.5 w-1.5 rounded-full bg-[#4ADE80] kato-dot-bounce" style={{ animationDelay: '.32s' }}/><span className="ml-2 text-[10px] text-[#A3B899]">Kato is thinking…</span></div>}</div></div></div>}
              <div ref={bottomRef}/>
            </div>
          </div>
          {error && <div className="relative z-20 mx-auto mb-2 w-full max-w-[820px] px-4"><div className="rounded-xl border border-[#D96256]/30 bg-[#2E211D] px-3 py-2.5 text-[11px] leading-5 text-[#F29B8E]">{error}</div></div>}
          <div className="relative z-20 shrink-0 border-t border-white/[0.07] bg-[#0E2319]/95 px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl sm:px-6">
            <form onSubmit={event => void sendMessage(event)} className="mx-auto w-full max-w-[820px]">
              {leafAttached && <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#4ADE80]/20 bg-[#153124] px-3 py-1.5 text-[10px] text-[#CFE5D3]"><Leaf className="h-3.5 w-3.5 text-[#4ADE80]"/>Selected farm context<button type="button" onClick={() => setLeafAttached(false)} aria-label="Remove farm context chip" className="ml-1 rounded-full p-0.5 hover:bg-white/10"><X className="h-3 w-3"/></button></div>}
              <div className="flex min-h-[54px] items-center gap-2 rounded-[18px] border border-white/[0.12] bg-[#153124] px-2.5 py-2 transition focus-within:border-[#4ADE80]/50">
                <button type="button" onClick={() => setLeafAttached(value => !value)} aria-label="Toggle farm context chip" title="Show selected farm context" className={'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ' + (leafAttached ? 'bg-[#244C31] text-[#4ADE80]' : 'text-[#A3B899] hover:bg-white/[0.06]')}><Plus className="h-5 w-5"/><Leaf className="-ml-2 -mt-2 h-3 w-3"/></button>
                <input value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} placeholder={activeTopic?.placeholder || 'Message Kato about your farm…'} className="h-10 min-w-0 flex-1 bg-transparent px-1 text-[12px] text-white outline-none placeholder:text-[#78927F]" aria-label="Message Kato"/>
                <button type="button" onClick={() => { setVoiceError(''); setVoiceOpen(true); }} aria-label="Open voice input" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#A3B899] transition hover:bg-white/[0.06] hover:text-white"><Mic className="h-[18px] w-[18px]"/></button>
                <button type="submit" disabled={!input.trim() || sending} aria-label="Send message" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#34A853] text-[#082012] transition hover:bg-[#4ADE80] disabled:cursor-not-allowed disabled:opacity-40"><Send className="h-[17px] w-[17px]"/></button>
              </div>
              <div className="mt-2 flex items-center gap-2 overflow-x-auto pb-1">
                {TOPIC_MODES.map(mode => <button key={mode.id} type="button" onClick={() => setTopicMode(current => current === mode.id ? null : mode.id)} className={'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[9px] font-semibold transition ' + (topicMode === mode.id ? 'border-[#4ADE80]/50 bg-[#21472D] text-[#B9F0C0]' : 'border-white/[0.09] bg-white/[0.035] text-[#A3B899] hover:border-white/[0.18]')}><mode.Icon className="h-3 w-3"/>{mode.label}{topicMode === mode.id && <Check className="h-3 w-3"/>}</button>)}
              </div>
              <p className="mt-1 text-center text-[9px] text-[#66806D]">Kato uses your selected farm context to make advice relevant.</p>
            </form>
          </div>
        </main>
      </section>
      {voiceOpen && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#06150D]/80 p-4 backdrop-blur-md" onClick={closeVoice}>
        <section role="dialog" aria-modal="true" aria-labelledby="kato-voice-title" className="relative w-full max-w-[390px] overflow-hidden rounded-[28px] border border-white/[0.10] bg-[#142F22] px-6 pb-6 pt-5 text-center shadow-2xl" onClick={event => event.stopPropagation()}>
          <button type="button" onClick={closeVoice} aria-label="Close voice modal" className="absolute right-4 top-4 rounded-full p-2 text-[#A3B899] hover:bg-white/[0.07]"><X className="h-5 w-5"/></button>
          <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-[#4ADE80]">Talk to Kato</p>
          <h2 id="kato-voice-title" className="mt-2 text-xl font-semibold text-white">Let's talk about your farm.</h2>
          <div className="relative mx-auto my-7 flex h-48 w-48 items-center justify-center"><span className="voice-ripple absolute inset-2 rounded-full border border-[#4ADE80]/35"/><span className="voice-ripple absolute inset-5 rounded-full border border-[#A3B899]/30" style={{ animationDelay: '.7s' }}/><span className="absolute inset-10 rounded-full bg-[#2B5B39]/45 blur-2xl"/><KatoBotanicalOrb/></div>
          <div className="mx-auto inline-flex rounded-full border border-white/[0.10] bg-[#0E2319] p-1">
            <button type="button" onClick={() => { speechRecognitionRef.current?.stop(); setVoiceLanguage('en'); setVoiceListening(false); }} className={'rounded-full px-4 py-2 text-[11px] font-semibold ' + (voiceLanguage === 'en' ? 'bg-[#34A853] text-[#082012]' : 'text-[#A3B899]')}>English</button>
            <button type="button" onClick={() => { speechRecognitionRef.current?.stop(); setVoiceLanguage('lg'); setVoiceListening(false); }} className={'rounded-full px-4 py-2 text-[11px] font-semibold ' + (voiceLanguage === 'lg' ? 'bg-[#34A853] text-[#082012]' : 'text-[#A3B899]')}>Luganda</button>
          </div>
          <p className="mt-4 text-[11px] text-[#A3B899]">{voiceListening ? 'Listening… speak clearly.' : 'Choose a language, then start speaking.'}</p>
          {voiceError && <p className="mt-2 rounded-lg bg-[#2E211D] px-3 py-2 text-[10px] leading-5 text-[#F29B8E]">{voiceError}</p>}
          <button type="button" onClick={startVoiceListening} disabled={voiceListening} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-[#4ADE80]/30 bg-[#1A3B2B] py-3 text-[11px] font-semibold text-[#DCE9DF] disabled:opacity-50"><Mic className="h-4 w-4"/>{voiceListening ? 'Listening…' : 'Start listening'}</button>
          <button type="button" onClick={sendVoiceSample} className="mt-2 w-full rounded-xl bg-[#34A853] px-4 py-3 text-[11px] font-bold text-[#082012] hover:bg-[#4ADE80]">{voiceLanguage === 'en' ? 'Send: “What should I focus on today?”' : 'Send: “Leero nkole ki ku nnimiro yange?”'}</button>
        </section>
      </div>}
    </div>
  );
}
