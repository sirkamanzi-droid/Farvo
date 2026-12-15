import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Farm, WeatherData } from '../types';
import {
  ArrowLeft, ArrowRight, Bell, BookOpen, BrainCircuit, ChartColumn, ChartLine, ChartPie,
  CheckCircle2, ChevronDown, ChevronRight, CloudRain, Droplets, FileText, Filter, Leaf,
  Lightbulb, MapPin, MessageCircle, RefreshCw, Search, ShieldAlert, Sprout, Tractor,
  TrendingUp, Wheat, Wind, Activity, FlaskConical, PawPrint, Store, CalendarDays,
  CircleHelp, Clock3, ExternalLink, Bookmark, Share2, BarChart3
} from 'lucide-react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar
} from 'recharts';

type Props = {
  farm: Farm;
  userId: string;
  weather: WeatherData | null;
  onWeather: () => void;
  onDisease: () => void;
  onSoil: () => void;
  onAskKato: (question: string) => void;
  onUpdates: () => void;
};
type PillarId = 'crops' | 'livestock' | 'soil' | 'environment' | 'production' | 'markets';
type CropRow = { id: string; crop_name: string; variety: string | null; planting_date: string | null; growth_stage: string | null; created_at: string };
type EventRow = { id: string; event_type: string; source: string; occurred_at: string; payload: Record<string, unknown> };
type SoilRow = { id: string; crop: string | null; mode: string | null; measured_ph: number | null; texture: string | null; drainage: string | null; created_at: string };

const PILLARS: { id: PillarId; title: string; subtitle: string; icon: React.ElementType; image: string; color: string }[] = [
  { id: 'crops', title: 'Crop Intelligence', subtitle: 'Health, growth, pests and diseases', icon: Leaf, image: '/farm-background.webp', color: '#75D58A' },
  { id: 'livestock', title: 'Livestock Intelligence', subtitle: 'Animal health and productivity', icon: PawPrint, image: '/farm-opportunity.webp', color: '#D4C27A' },
  { id: 'soil', title: 'Soil & Land Intelligence', subtitle: 'Fertility, soil and land conditions', icon: FlaskConical, image: '/My%20farm.png', color: '#C9A77A' },
  { id: 'environment', title: 'Environmental Intelligence', subtitle: 'Weather, rainfall and climate', icon: CloudRain, image: '/farm-background.webp', color: '#77B7E8' },
  { id: 'production', title: 'Production Intelligence', subtitle: 'Harvest, yield and farm efficiency', icon: Tractor, image: '/farm-opportunity.webp', color: '#A6D18C' },
  { id: 'markets', title: 'Market & Economic Intelligence', subtitle: 'Prices, buyers, costs and demand', icon: Store, image: '/farm-opportunity.webp', color: '#D7BD70' },
];

const fmtDate = (value: string) => new Date(value).toLocaleDateString('en-UG', { day: 'numeric', month: 'short', year: 'numeric' });
const eventLabel = (event: EventRow) => {
  const p = event.payload || {};
  if (event.event_type === 'disease_detection') return String(p.crop_name || p.cropName || 'Crop') + ' health check';
  if (event.event_type === 'soil_assessment') return 'Soil assessment';
  if (event.event_type === 'livestock_update') return 'Livestock record updated';
  if (event.event_type === 'crop_update') return String(p.crop_name || p.cropName || 'Crop') + ' record updated';
  if (event.event_type === 'alert') return String(p.title || 'Farm alert');
  if (event.event_type === 'advice') return 'Farm guidance recorded';
  if (event.event_type === 'follow_up') return 'Farm follow-up';
  return event.event_type.replaceAll('_', ' ');
};

function SectionTitle({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: React.ReactNode }) {
  return <div className="mb-3 flex items-end justify-between gap-3"><div>{eyebrow && <p className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#8DBD91]">{eyebrow}</p>}<h2 className="mt-1 text-[18px] font-semibold tracking-[-.025em] text-white">{title}</h2></div>{action}</div>;
}
function EmptyState({ title, body, action, onAction }: { title: string; body: string; action?: string; onAction?: () => void }) {
  return <div className="rounded-2xl border border-dashed border-white/10 bg-[#10271C] px-4 py-5 text-center"><div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-white/[.05] text-[#91B49A]"><CircleHelp className="h-5 w-5"/></div><p className="mt-3 text-sm font-semibold text-white">{title}</p><p className="mx-auto mt-1 max-w-xs text-xs leading-5 text-[#A3B899]">{body}</p>{action && onAction && <button onClick={onAction} className="mt-3 rounded-full border border-[#4B9B5B]/50 px-4 py-2 text-xs font-semibold text-[#BCE8C0]">{action}</button>}</div>;
}
function Metric({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: React.ComponentType<{ className?: string }> }) {
  return <div className="rounded-2xl border border-white/[.07] bg-[#142F22] p-3"><Icon className="h-4 w-4 text-[#70C982]"/><p className="mt-3 text-xl font-semibold tracking-tight text-white">{value}</p><p className="mt-0.5 text-[11px] font-medium text-[#DCE9DE]">{label}</p><p className="mt-1 text-[10px] leading-4 text-[#8FA697]">{note}</p></div>;
}

export default function IntelligenceHub({ farm, userId, weather, onWeather, onDisease, onSoil, onAskKato, onUpdates }: Props) {
  const [selectedPillar, setSelectedPillar] = useState<PillarId | null>(null);
  const [crops, setCrops] = useState<CropRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [soilReports, setSoilReports] = useState<SoilRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState('');
  const [period, setPeriod] = useState('7 days');
  const [search, setSearch] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const [expandedInsight, setExpandedInsight] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setDataError('');
    Promise.all([
      supabase.from('farm_crops').select('id,crop_name,variety,planting_date,growth_stage,created_at').eq('farm_id', farm.id).eq('user_id', userId).eq('is_active', true).order('created_at', { ascending: false }).limit(40),
      supabase.from('farm_events').select('id,event_type,source,occurred_at,payload').eq('farm_id', farm.id).eq('user_id', userId).order('occurred_at', { ascending: false }).limit(40),
      supabase.from('soil_assessments').select('id,crop,mode,measured_ph,texture,drainage,created_at').eq('farm_id', farm.id).eq('user_id', userId).order('created_at', { ascending: false }).limit(20)
    ]).then(([cropResult, eventResult, soilResult]) => {
      if (!live) return;
      const errors = [cropResult.error, eventResult.error, soilResult.error].filter(Boolean);
      if (errors.length) setDataError('Some farm records could not be loaded. Available information is still shown.');
      setCrops((cropResult.data || []) as CropRow[]);
      setEvents((eventResult.data || []) as EventRow[]);
      setSoilReports((soilResult.data || []) as SoilRow[]);
      setLoading(false);
    }).catch(() => { if (live) { setDataError('Farm intelligence records are temporarily unavailable.'); setLoading(false); } });
    return () => { live = false; };
  }, [farm.id, userId]);

  const diseaseEvents = events.filter(e => e.event_type === 'disease_detection');
  const livestockEvents = events.filter(e => e.event_type === 'livestock_update');
  const recentEvents = events.slice(0, 5);
  const forecast = weather?.daily?.slice(0, 7).map(day => ({ day: new Date(day.date + 'T12:00:00').toLocaleDateString('en', { weekday: 'short' }), rain: day.precipitation ?? 0, high: day.maxTemp, low: day.minTemp })) ?? [];
  const weatherHasRain = weather?.daily?.some(d => d.precipitationProbability != null) ?? false;
  const priority = useMemo(() => {
    const items: { id: string; title: string; detail: string; tag: string; type: 'watch' | 'info' | 'opportunity'; action: () => void }[] = [];
    const rainy = weather?.daily?.slice(0, 3).find(d => (d.precipitationProbability ?? 0) >= 60);
    if (rainy) items.push({ id: 'rain', title: 'Rain is likely in the near-term forecast', detail: 'Review the farm forecast before scheduling field activities. This is a forecast, not a rainfall observation.', tag: 'Weather watch', type: 'watch', action: onWeather });
    if (diseaseEvents[0]) items.push({ id: 'crop', title: 'A crop health check is on record', detail: 'Open the crop health workspace to review the saved check and its findings.', tag: 'Crop health', type: 'info', action: onDisease });
    if (soilReports.length) items.push({ id: 'soil', title: 'Soil information is available for this farm', detail: 'Review the latest soil report and distinguish measured results from guided estimates.', tag: 'Soil report', type: 'info', action: onSoil });
    return items.slice(0, 3);
  }, [weather, diseaseEvents.length, soilReports.length, onWeather, onDisease, onSoil]);

  const askAboutPillar = (pillar: PillarId) => {
    const label = PILLARS.find(p => p.id === pillar)?.title || 'farm intelligence';
    onAskKato('Help me understand the ' + label + ' for ' + farm.label + '. Use only information available for this selected farm and explain any missing data.');
  };
  const goToPillar = (id: PillarId) => {
    if (id === 'environment') { onWeather(); return; }
    if (id === 'crops' && crops.length === 0) { setSelectedPillar(id); return; }
    if (id === 'soil' && soilReports.length === 0) { setSelectedPillar(id); return; }
    setSelectedPillar(id);
  };

  if (selectedPillar) {
    const pillar = PILLARS.find(p => p.id === selectedPillar)!;
    const Icon = pillar.icon;
    const filteredEvents = events.filter(e => selectedPillar === 'crops' ? ['disease_detection','crop_update','alert','advice','follow_up'].includes(e.event_type) : selectedPillar === 'livestock' ? e.event_type === 'livestock_update' : selectedPillar === 'soil' ? e.event_type === 'soil_assessment' : selectedPillar === 'production' ? ['crop_update','follow_up'].includes(e.event_type) : e.event_type === 'alert');
    const titleByPillar: Record<PillarId, string> = { crops: 'Crop health and growth', livestock: 'Herd and animal records', soil: 'Soil reports and land conditions', environment: 'Weather and environmental conditions', production: 'Harvest and productivity records', markets: 'Market and farm economics' };
    return <div className="min-h-[calc(100dvh-76px)] bg-[#0E2319] pb-28 text-white">
      <div className="sticky top-0 z-20 border-b border-white/[.08] bg-[#0E2319]/95 px-4 py-3 backdrop-blur-xl"><div className="mx-auto flex max-w-3xl items-center gap-3"><button onClick={() => setSelectedPillar(null)} aria-label="Back to Intelligence" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[.06]"><ArrowLeft className="h-5 w-5"/></button><div className="min-w-0 flex-1"><p className="text-[10px] uppercase tracking-[.16em] text-[#8EAD98]">Intelligence workspace</p><h1 className="truncate text-[17px] font-semibold">{pillar.title}</h1></div><button onClick={() => askAboutPillar(selectedPillar)} aria-label="Ask Kato" className="flex h-10 items-center gap-2 rounded-full border border-white/10 px-3 text-xs font-semibold"><MessageCircle className="h-4 w-4 text-[#72CE84]"/> Ask Kato</button></div></div>
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-5">
        <section className="relative overflow-hidden rounded-[22px] border border-white/10">
          <img src={pillar.image} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35"/>
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B1D13] via-[#0B1D13]/90 to-[#0B1D13]/35"/>
          <div className="relative p-5"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#244A30] text-[#A7E1A9]"><Icon className="h-6 w-6"/></div><h2 className="mt-4 text-2xl font-semibold tracking-tight">{pillar.title}</h2><p className="mt-1 max-w-sm text-xs leading-5 text-[#C0D0C3]">{pillar.subtitle}. Insights are shown only when supported by this farm's records or connected data.</p><div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-white/10 px-3 py-1.5 text-[10px] text-white">{farm.label}</span><span className="rounded-full bg-white/10 px-3 py-1.5 text-[10px] text-white">{farm.district.name}</span></div></div>
        </section>
        {selectedPillar === 'crops' && <><div className="grid grid-cols-2 gap-3"><Metric label="Registered crops" value={String(crops.length)} note="Active records on this farm" icon={Wheat}/><Metric label="Saved health checks" value={String(diseaseEvents.length)} note="Recorded crop checks" icon={ShieldAlert}/></div><SectionTitle title="Your registered crops" action={<button onClick={onDisease} className="text-xs font-semibold text-[#91D99B]">Crop check →</button>}/>{crops.length ? <div className="space-y-2">{crops.map(c => <div key={c.id} className="flex items-center gap-3 rounded-2xl border border-white/[.08] bg-[#142F22] p-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#234B32] text-[#8FE09B]"><Leaf className="h-5 w-5"/></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{c.crop_name}</p><p className="mt-0.5 text-[11px] text-[#9EB4A3]">{[c.variety, c.growth_stage, c.planting_date ? 'Planted ' + fmtDate(c.planting_date) : ''].filter(Boolean).join(' · ') || 'Crop details not yet recorded'}</p></div><ChevronRight className="h-4 w-4 text-[#83A18D]"/></div>)}</div> : <EmptyState title="No crop records yet" body="Add crops in My Farm to make crop intelligence specific to this farm."/>}<button onClick={onDisease} className="w-full rounded-full bg-[#39A956] py-3 text-sm font-semibold text-[#082012]">Open crop health check <ArrowRight className="ml-1 inline h-4 w-4"/></button></>}
        {selectedPillar === 'livestock' && <><div className="grid grid-cols-2 gap-3"><Metric label="Livestock updates" value={String(livestockEvents.length)} note="Saved farm event records" icon={PawPrint}/><Metric label="Recent records" value={String(livestockEvents.slice(0,5).length)} note="Latest updates available" icon={Activity}/></div>{livestockEvents.length ? <div className="space-y-2">{livestockEvents.slice(0,8).map(e => <div key={e.id} className="rounded-2xl border border-white/[.08] bg-[#142F22] p-3"><p className="text-sm font-semibold">{eventLabel(e)}</p><p className="mt-1 text-[11px] text-[#9EB4A3]">{fmtDate(e.occurred_at)} · {e.source}</p></div>)}</div> : <EmptyState title="No livestock records available" body="Livestock intelligence will become more useful when animal records and updates are recorded for this farm."/>}<button onClick={() => askAboutPillar('livestock')} className="w-full rounded-full bg-[#39A956] py-3 text-sm font-semibold text-[#082012]">Ask Kato about livestock <ArrowRight className="ml-1 inline h-4 w-4"/></button></>}
        {selectedPillar === 'soil' && <><div className="grid grid-cols-2 gap-3"><Metric label="Soil reports" value={String(soilReports.length)} note="Saved assessments" icon={FlaskConical}/><Metric label="Measured pH" value={soilReports.find(r => r.measured_ph != null)?.measured_ph?.toFixed(1) ?? '—'} note="Latest measured result only" icon={Activity}/></div>{soilReports.length ? <div className="space-y-2">{soilReports.map(r => <div key={r.id} className="rounded-2xl border border-white/[.08] bg-[#142F22] p-4"><div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">{r.crop || 'General soil assessment'}</p><span className="rounded-full bg-white/10 px-2 py-1 text-[10px] text-[#C5D6C8]">{r.mode || 'Assessment'}</span></div><div className="mt-3 grid grid-cols-3 gap-2 text-xs"><div><p className="text-[#8FA697]">Measured pH</p><p className="mt-1 font-semibold">{r.measured_ph ?? 'Not recorded'}</p></div><div><p className="text-[#8FA697]">Texture</p><p className="mt-1 font-semibold">{r.texture || 'Not recorded'}</p></div><div><p className="text-[#8FA697]">Drainage</p><p className="mt-1 font-semibold">{r.drainage || 'Not recorded'}</p></div></div><p className="mt-3 text-[10px] text-[#8FA697]">{fmtDate(r.created_at)}</p></div>)}</div> : <EmptyState title="No soil report saved" body="Soil intelligence needs a soil assessment or test. Omulimi will not invent soil measurements." action="Open Soil Intelligence" onAction={onSoil}/>}<button onClick={onSoil} className="w-full rounded-full bg-[#39A956] py-3 text-sm font-semibold text-[#082012]">Open soil assessment <ArrowRight className="ml-1 inline h-4 w-4"/></button></>}
        {selectedPillar === 'environment' && <><div className="grid grid-cols-2 gap-3"><Metric label="Current temperature" value={weather ? Math.round(weather.current.temperature) + '°C' : '—'} note={weather ? 'Connected farm forecast' : 'Weather data unavailable'} icon={CloudRain}/><Metric label="Rain chance" value={weather?.daily?.[0]?.precipitationProbability != null ? weather.daily[0].precipitationProbability + '%' : '—'} note="Today's forecast probability" icon={Droplets}/></div>{forecast.length ? <div className="rounded-2xl border border-white/[.08] bg-[#142F22] p-4"><div className="mb-3 flex items-center justify-between"><p className="text-sm font-semibold">7-day rainfall outlook</p><span className="text-[10px] text-[#8FA697]">Forecast · mm</span></div><div className="h-48"><ResponsiveContainer width="100%" height="100%"><BarChart data={forecast}><CartesianGrid stroke="rgba(255,255,255,.08)" vertical={false}/><XAxis dataKey="day" tick={{fill:'#9DB2A3',fontSize:10}} axisLine={false} tickLine={false}/><YAxis tick={{fill:'#9DB2A3',fontSize:10}} axisLine={false} tickLine={false}/><Tooltip contentStyle={{background:'#10251B',border:'1px solid rgba(255,255,255,.12)',borderRadius:12,color:'#fff'}}/><Bar dataKey="rain" name="Rainfall" fill="#5EABD9" radius={[5,5,0,0]}/></BarChart></ResponsiveContainer></div><p className="mt-2 text-[10px] text-[#8FA697]">Daily precipitation forecast. Not a measured rainfall total.</p></div> : <EmptyState title="Farm forecast unavailable" body="A weather forecast has not loaded for this selected farm yet." action="Open full forecast" onAction={onWeather}/>}<button onClick={onWeather} className="w-full rounded-full bg-[#39A956] py-3 text-sm font-semibold text-[#082012]">Open full weather forecast <ArrowRight className="ml-1 inline h-4 w-4"/></button></>}
        {selectedPillar === 'production' && <><div className="grid grid-cols-2 gap-3"><Metric label="Active crop records" value={String(crops.length)} note="Production inputs recorded" icon={Wheat}/><Metric label="Farm activity records" value={String(events.length)} note="Across available event history" icon={Activity}/></div><EmptyState title="Production history is not complete yet" body="Harvest quantities, sales, losses and season records are needed before Omulimi can calculate yields or show honest production trends." action="Ask Kato what to record" onAction={() => askAboutPillar('production')}/></>}
        {selectedPillar === 'markets' && <><div className="grid grid-cols-2 gap-3"><Metric label="Verified price feeds" value="—" note="No live market feed connected" icon={Store}/><Metric label="Buyer opportunities" value="—" note="No verified buyer feed available" icon={TrendingUp}/></div><EmptyState title="Market data is not connected yet" body="Omulimi will only show prices, buyers and profitability when it has current, traceable market data and the farm's cost records." action="Ask Kato about market records" onAction={() => askAboutPillar('markets')}/></>}
        {filteredEvents.length > 0 && <section><SectionTitle title="Recent farm records"/><div className="space-y-2">{filteredEvents.slice(0,6).map(e => <div key={e.id} className="flex items-center gap-3 rounded-xl bg-[#142F22] p-3"><Clock3 className="h-4 w-4 text-[#7CCB8A]"/><div className="min-w-0 flex-1"><p className="text-xs font-semibold">{eventLabel(e)}</p><p className="text-[10px] text-[#8FA697]">{fmtDate(e.occurred_at)}</p></div></div>)}</div></section>}
        <div className="rounded-2xl border border-white/[.08] bg-[#142F22] p-4"><p className="text-sm font-semibold">Understand this intelligence</p><p className="mt-1 text-xs leading-5 text-[#9FB5A5]">Ask Kato to explain findings using the records and information available for {farm.label}.</p><button onClick={() => askAboutPillar(selectedPillar)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-white/10 bg-white/[.06] py-3 text-xs font-semibold"><MessageCircle className="h-4 w-4 text-[#76D48A]"/> Ask Kato about {pillar.title.replace(' Intelligence','')}</button></div>
      </main>
    </div>;
  }

  const location = [farm.subcounty, farm.district.name].filter(Boolean).join(', ');
  const coverage = [
    { label: 'Crops', value: crops.length, icon: Leaf },
    { label: 'Livestock records', value: livestockEvents.length, icon: PawPrint },
    { label: 'Soil reports', value: soilReports.length, icon: FlaskConical },
    { label: 'Farm events', value: events.length, icon: Activity },
  ];
  const insightCards = priority;
  const filtered = recentEvents.filter(e => (eventLabel(e) + ' ' + e.source).toLowerCase().includes(search.toLowerCase()));
  const overviewStatus = loading ? 'Updating farm intelligence' : dataError ? 'Some records unavailable' : events.length || crops.length || soilReports.length ? 'Farm records connected' : 'Building your farm intelligence';
  return <div className="min-h-[calc(100dvh-76px)] bg-[#0E2319] pb-28 text-white">
    <header className="sticky top-0 z-20 border-b border-white/[.08] bg-[#0E2319]/95 px-4 py-3 backdrop-blur-xl"><div className="mx-auto flex max-w-3xl items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#183B29] text-[#63CA7A]"><BrainCircuit className="h-5 w-5"/></div><div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-[.17em] text-[#8EAD98]">Omulimi · Agricultural intelligence</p><h1 className="text-[21px] font-semibold tracking-[-.04em]">Intelligence</h1></div><button onClick={onUpdates} aria-label="Open updates" className="relative flex h-10 w-10 items-center justify-center rounded-full text-[#DCE9DE]"><Bell className="h-5 w-5"/></button></div></header>
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-5">
      <section className="relative overflow-hidden rounded-[24px] border border-white/[.09] bg-[#142F22]">
        <img src="/farm-background.webp" alt="" className="absolute inset-0 h-full w-full object-cover opacity-45"/>
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B1D13]/95 via-[#0B1D13]/75 to-[#0B1D13]/20"/>
        <div className="relative p-5"><div className="flex items-center justify-between gap-3"><span className="rounded-full border border-white/15 bg-black/20 px-3 py-1.5 text-[10px] text-[#D5E7D8]"><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#69CF7D]"/> {overviewStatus}</span><button className="flex items-center gap-1 rounded-full border border-white/15 bg-black/20 px-3 py-1.5 text-[11px] font-medium" onClick={() => onUpdates()}><MapPin className="h-3 w-3"/>{farm.label}<ChevronDown className="h-3 w-3"/></button></div><h2 className="mt-5 max-w-sm text-[25px] font-semibold leading-[1.12] tracking-[-.04em]">Your farm intelligence overview</h2><p className="mt-2 max-w-sm text-xs leading-5 text-[#D2E0D5]">{farm.label} · {location}. Omulimi connects the records and trusted data available for this farm to help you understand what is changing.</p><div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-white/10 px-3 py-1.5 text-[10px]">6 intelligence pillars</span><span className="rounded-full bg-white/10 px-3 py-1.5 text-[10px]">{loading ? 'Checking records…' : crops.length + ' active crop records'}</span></div></div>
      </section>
      {dataError && <p className="rounded-xl border border-amber-300/20 bg-amber-300/10 p-3 text-xs text-amber-100">{dataError}</p>}
      <section><SectionTitle eyebrow="Whole-farm context" title="Your farm at a glance"/><div className="grid grid-cols-2 gap-3">{coverage.map(item => <Metric key={item.label} label={item.label} value={loading ? '—' : String(item.value)} note={item.label === 'Farm events' ? 'Recorded activity and follow-ups' : 'Saved on this selected farm'} icon={item.icon}/>)}</div></section>
      <section><SectionTitle eyebrow="What deserves attention" title="Priority insights" action={<button onClick={onUpdates} className="text-xs font-semibold text-[#9BDEA5]">View all <ArrowRight className="ml-1 inline h-3 w-3"/></button>}/>{insightCards.length ? <div className="space-y-2">{insightCards.map(item => <div key={item.id} className="overflow-hidden rounded-2xl border border-white/[.08] bg-[#142F22]"><button onClick={() => setExpandedInsight(expandedInsight === item.id ? null : item.id)} className="flex w-full items-center gap-3 p-3 text-left"><span className={'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl '+(item.type === 'watch' ? 'bg-[#5C3B24] text-[#F0C27B]' : 'bg-[#21462E] text-[#8DDB9B]')}>{item.type === 'watch' ? <ShieldAlert className="h-5 w-5"/> : <Lightbulb className="h-5 w-5"/>}</span><span className="min-w-0 flex-1"><span className="block text-[10px] text-[#A3B899]">{item.tag}</span><span className="mt-0.5 block text-sm font-semibold">{item.title}</span></span><ChevronRight className="h-4 w-4 text-[#8DA393]"/></button>{expandedInsight === item.id && <div className="border-t border-white/[.07] px-4 pb-4 pt-3"><p className="text-xs leading-5 text-[#B6C8BA]">{item.detail}</p><button onClick={item.action} className="mt-3 rounded-full bg-[#39A956] px-4 py-2 text-xs font-semibold text-[#082012]">Review details <ArrowRight className="ml-1 inline h-3 w-3"/></button></div>}</div>)}</div> : <EmptyState title="No priority findings right now" body={loading ? 'Checking available farm records and forecast information.' : 'No current priority finding can be confirmed from the information available. Keep your farm records updated to improve coverage.'}/>}</section>
      <section><SectionTitle eyebrow="Explore deeper analysis" title="Six intelligence pillars"/><div className="grid grid-cols-2 gap-3">{PILLARS.map(p => { const Icon = p.icon; const count = p.id === 'crops' ? crops.length : p.id === 'livestock' ? livestockEvents.length : p.id === 'soil' ? soilReports.length : p.id === 'environment' ? (weather ? 1 : 0) : p.id === 'production' ? events.filter(e => e.event_type === 'crop_update').length : 0; return <button key={p.id} onClick={() => goToPillar(p.id)} className="group relative min-h-[156px] overflow-hidden rounded-[19px] border border-white/[.09] bg-[#142F22] text-left"><img src={p.image} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35 transition duration-500 group-hover:scale-105"/><div className="absolute inset-0 bg-gradient-to-t from-[#08170F] via-[#0D2117]/65 to-[#0D2117]/10"/><div className="relative flex h-full min-h-[156px] flex-col justify-between p-3"><div className="flex items-center justify-between"><span className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#0B1D13]/65" style={{color:p.color}}><Icon className="h-5 w-5"/></span><span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/20"><ArrowRight className="h-4 w-4"/></span></div><div><p className="text-[13px] font-semibold leading-4 text-white">{p.title}</p><p className="mt-1 text-[10px] leading-4 text-[#C1D0C4]">{p.subtitle}</p><p className="mt-2 text-[9px] text-[#A4D9AA]">{count} {p.id === 'crops' ? 'crops' : p.id === 'soil' ? 'reports' : 'records'}</p></div></div></button>; })}</div></section>
      <section><SectionTitle eyebrow="Historical understanding" title="Farm trends & performance"/><div className="rounded-2xl border border-white/[.08] bg-[#142F22] p-4"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-semibold">Recorded farm activity</p><p className="mt-1 text-[10px] text-[#8FA697]">Activity history · not a yield estimate</p></div><select value={period} onChange={e => setPeriod(e.target.value)} className="rounded-full border border-white/10 bg-[#0E2319] px-3 py-2 text-[10px] text-white"><option>7 days</option><option>30 days</option><option>90 days</option><option>All time</option></select></div>{events.length ? <div className="mt-4 space-y-2">{events.filter(e => period === 'All time' || Date.now() - new Date(e.occurred_at).getTime() <= (period === '7 days' ? 7 : period === '30 days' ? 30 : 90) * 86400000).slice(0,6).map(e => <div key={e.id} className="flex items-center gap-3"><span className="h-2 w-2 rounded-full bg-[#68C97C]"/><span className="flex-1 text-xs text-[#DCE9DE]">{eventLabel(e)}</span><span className="text-[10px] text-[#8FA697]">{fmtDate(e.occurred_at)}</span></div>)}</div> : <p className="mt-4 text-xs leading-5 text-[#9FB5A5]">As harvest, sales, cost and farm activity records accumulate, Omulimi will show meaningful comparisons here. No performance figures are estimated from missing records.</p>}</div></section>
      <section><SectionTitle eyebrow="Your farm's intelligence library" title="Intelligence reports" action={<button onClick={() => setSelectedPillar('production')} className="text-xs font-semibold text-[#9BDEA5]">Explore <ArrowRight className="ml-1 inline h-3 w-3"/></button>}/><div className="rounded-2xl border border-white/[.08] bg-[#142F22] p-4"><div className="flex items-center gap-3"><span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#244A30] text-[#8ED99A]"><FileText className="h-5 w-5"/></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold">Farm intelligence history</p><p className="mt-1 text-[11px] text-[#9FB5A5]">{events.length} recorded events · {soilReports.length} soil reports</p></div><ChevronRight className="h-4 w-4 text-[#8FA697]"/></div><p className="mt-3 text-xs leading-5 text-[#A3B899]">Review recorded findings and reports. Detailed report generation will expand as more verified farm data becomes available.</p></div></section>
      <section><SectionTitle eyebrow="Search your farm intelligence" title="Find a record or insight"/><div className="flex items-center gap-2 rounded-full border border-white/10 bg-[#142F22] px-4"><Search className="h-4 w-4 text-[#8FA697]"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search recent farm records..." className="h-11 min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-[#718A79]"/></div>{search.trim() && <div className="mt-2 space-y-2">{filtered.length ? filtered.map(e => <div key={e.id} className="rounded-xl bg-[#142F22] p-3 text-xs">{eventLabel(e)} <span className="text-[#8FA697]">· {fmtDate(e.occurred_at)}</span></div>) : <p className="px-2 py-2 text-xs text-[#8FA697]">No matching recent records.</p>}</div>}</section>
      <section className="rounded-2xl border border-[#3C7650]/40 bg-[#142F22] p-4"><div className="flex items-center gap-3"><img src="/kato-mascot.png" alt="" className="h-14 w-12 object-contain"/><div className="min-w-0 flex-1"><p className="text-sm font-semibold">Investigate with Kato</p><p className="mt-1 text-[11px] leading-4 text-[#A3B899]">Ask about this farm's findings, data and recommendations.</p></div></div><button onClick={() => onAskKato('Give me a grounded overview of ' + farm.label + ' using the farm records and connected information currently available. Clearly identify missing information.')} className="mt-3 w-full rounded-full bg-[#39A956] py-3 text-sm font-semibold text-[#082012]">Ask Kato about my farm <ArrowRight className="ml-1 inline h-4 w-4"/></button></section>
    </main>
  </div>;
}
