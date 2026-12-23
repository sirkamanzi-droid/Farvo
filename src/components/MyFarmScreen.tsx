import { useEffect, useState } from 'react';
import { Bell, Check, ChevronDown, Clock3, ClipboardCheck, Layers3, Map, MessageCircle, Plus, Sprout, X } from 'lucide-react';
import type { Farm } from '../types';
import { supabase } from '../lib/supabase';
import { recordFarmEvent } from '../lib/farmEvents';
import { SUPPORTED_CROP_NAMES } from '../data/supportedCrops';
import { fetchPublishedCrops, fetchPublishedCropVarieties, type CropCatalogueEntry, type CatalogueEntity } from '../data/agriculturalCatalogue';

type Props = {
  farm: Farm;
  farms: Farm[];
  userId: string;
  onAddFarm: () => void;
  onEditFarm: () => void;
  onSelectFarm: (farm: Farm) => void;
  onOpenUpdates: () => void;
  onOpenAccount: () => void;
};

type CropRow = {
  id: string;
  crop_name: string;
  variety: string | null;
  planting_date: string | null;
  growth_stage: string | null;
  plot_id: string | null;
  crop_id?: string | null;
  variety_id?: string | null;
  catalogue_link_status?: string | null;
  created_at: string;
};
type FarmEvent = {
  id: string;
  event_type: string;
  source: string;
  occurred_at: string;
  payload: Record<string, unknown> | null;
};

const dateLabel = (value: string | null) => value
  ? new Date(value + (value.length === 10 ? 'T00:00:00' : '')).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  : null;
const payloadText = (payload: Record<string, unknown> | null, keys: string[]) => {
  for (const key of keys) {
    const value = payload?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
};

export default function MyFarmScreen({ farm, farms, userId, onAddFarm, onEditFarm, onSelectFarm, onOpenUpdates, onOpenAccount }: Props) {
  const [farmMenu, setFarmMenu] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [farmIdentityVisible, setFarmIdentityVisible] = useState(true);
  useEffect(() => {
    let previousY = window.scrollY;
    const handleScroll = () => {
      const currentY = window.scrollY;
      setHeaderScrolled(currentY > 24);
      if (currentY < 24) setFarmIdentityVisible(true);
      else if (currentY > previousY + 1) setFarmIdentityVisible(false);
      else if (currentY < previousY - 1) setFarmIdentityVisible(true);
      previousY = currentY;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);
  const [crops, setCrops] = useState<CropRow[]>([]);
  const [plots, setPlots] = useState<Array<{ id: string; label: string; area_acres: number | null; boundary_status: string }>>([]);
  const [events, setEvents] = useState<FarmEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSheet, setActiveSheet] = useState<'timeline' | 'soil' | 'checks' | 'profile' | null>(null);
  const [whyEvent, setWhyEvent] = useState<FarmEvent | null>(null);
  const [answering, setAnswering] = useState(false);
  const [answeredIds, setAnsweredIds] = useState<string[]>([]);
  const [showAddCrop, setShowAddCrop] = useState(false);
  const [newCropName, setNewCropName] = useState('');
  const [newCropCatalogueId, setNewCropCatalogueId] = useState('');
  const [publishedCrops, setPublishedCrops] = useState<CropCatalogueEntry[]>([]);
  const [publishedVarieties, setPublishedVarieties] = useState<CatalogueEntity[]>([]);
  const [newVarietyCatalogueId, setNewVarietyCatalogueId] = useState('');
  const [newCropVariety, setNewCropVariety] = useState('');
  const [newCropDate, setNewCropDate] = useState('');
  const [newCropPlotId, setNewCropPlotId] = useState('');
  const [savingCrop, setSavingCrop] = useState(false);
  const [cropSaveError, setCropSaveError] = useState('');
  const [soilReports, setSoilReports] = useState<Array<{id:string;crop:string;mode:string;measured_ph:number|null;texture:string;drainage:string;created_at:string}>>([]);

  useEffect(() => {
    if (!plots.some(plot => plot.id === newCropPlotId)) setNewCropPlotId(plots[0]?.id ?? '');
  }, [plots, newCropPlotId]);

  useEffect(() => {
    let cancelled = false;
    void fetchPublishedCrops().then(entries => { if (!cancelled) setPublishedCrops(entries); }).catch(error => console.error('Could not load published crop catalogue:', error));
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!newCropCatalogueId) { setPublishedVarieties([]); return () => { cancelled = true; }; }
    void fetchPublishedCropVarieties(newCropCatalogueId).then(entries => { if (!cancelled) setPublishedVarieties(entries); }).catch(error => { console.error('Could not load published crop varieties:', error); if (!cancelled) setPublishedVarieties([]); });
    return () => { cancelled = true; };
  }, [newCropCatalogueId]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const [cropResult, plotResult, eventResult, soilResult] = await Promise.all([
        supabase.from('farm_crops').select('id,crop_name,variety,planting_date,growth_stage,plot_id,crop_id,variety_id,catalogue_link_status,created_at')
          .eq('farm_id', farm.id).eq('user_id', userId).eq('is_active', true).order('created_at', { ascending: true }),
        supabase.from('farm_plots').select('id,label,area_acres,boundary_status')
          .eq('farm_id', farm.id).eq('user_id', userId).order('created_at', { ascending: true }),
        supabase.from('farm_events').select('id,event_type,source,occurred_at,payload')
          .eq('farm_id', farm.id).eq('user_id', userId).order('occurred_at', { ascending: false }).limit(30),
        supabase.from('soil_assessments').select('id,crop,mode,measured_ph,texture,drainage,created_at').eq('farm_id', farm.id).eq('user_id', userId).order('created_at', { ascending: false }).limit(20),
      ]);
      if (cancelled) return;
      setCrops(cropResult.error ? [] : (cropResult.data ?? []) as CropRow[]);
      setPlots(plotResult.error ? [] : (plotResult.data ?? []) as typeof plots);
      setEvents(eventResult.error ? [] : (eventResult.data ?? []) as FarmEvent[]);
      setSoilReports(soilResult.error ? [] : (soilResult.data ?? []) as typeof soilReports);
      setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [farm.id, userId]);

  const location = [farm.district.name, farm.subcounty].filter(Boolean).join(' · ');
  const isExact = plots.some(plot => plot.boundary_status === 'mapped');
  const size = farm.farmSizeAcres ?? plots.find(plot => typeof plot.area_acres === 'number')?.area_acres ?? null;
  const katoEvents = events.filter(event => event.source === 'kato' && event.event_type !== 'farmer_reply');
  const attention = katoEvents.find(event => {
    const p = event.payload ?? {};
    return p.requires_response === true || p.response_status === 'pending' || p.needs_farmer_confirmation === true;
  });
  const visibleAttention = attention && !answeredIds.includes(attention.id) ? attention : null;
  const updates = katoEvents.filter(event => payloadText(event.payload, ['message', 'summary', 'title', 'question'])).slice(0, 2);
  const soilEvents = soilReports;
  const checkEvents = events.filter(event => /disease|vigour|crop_check|health_check|crop_scan/i.test(event.event_type));
  const timelineEvents = events.slice(0, 8);

  const answerAttention = async (answer: string) => {
    if (!visibleAttention || answering) return;
    setAnswering(true);
    await recordFarmEvent({
      userId, farmId: farm.id, eventType: 'farmer_reply', source: 'farmer',
      relatedEventId: visibleAttention.id,
      payload: { reply: answer, related_prompt: payloadText(visibleAttention.payload, ['question', 'title', 'message']) || 'Farm confirmation' },
    });
    setAnsweredIds(current => [...current, visibleAttention.id]);
    setAnswering(false);
  };

  const stageFor = (crop: CropRow) => {
    if (crop.growth_stage) return crop.growth_stage;
    if (!crop.planting_date) return 'Growth stage not recorded';
    const days = Math.max(0, Math.floor((Date.now() - new Date(crop.planting_date + 'T00:00:00').getTime()) / 86400000));
    return `About week ${Math.floor(days / 7) + 1} · estimated`;
  };

  const sheetTitle = activeSheet === 'timeline' ? 'Farm timeline' : activeSheet === 'soil' ? 'Soil record' : activeSheet === 'checks' ? 'Crop checks' : 'Farm profile';
  const sheetEvents = activeSheet === 'timeline' ? timelineEvents : activeSheet === 'checks' ? checkEvents : [];
  const eventTitle = (event: FarmEvent) => { const crop = payloadText(event.payload, ['crop_name']); const action = payloadText(event.payload, ['action', 'title', 'summary']); if (event.event_type === 'crop_update') return crop ? crop + (action === 'crop_registered' ? ' added to this farm' : ' updated') : 'Crop record updated'; if (event.event_type === 'farmer_reply') return 'Your response to Kato'; if (event.event_type.includes('disease')) return crop ? 'Crop health check · ' + crop : 'Crop health check'; if (event.event_type === 'vigour_reading') return crop ? 'Crop growth check · ' + crop : 'Crop growth check'; return action || event.event_type.replaceAll('_', ' '); };
  const saveNewCrop = async () => { const cropName = newCropName.trim(); if (!cropName) { setCropSaveError('Choose a crop first.'); return; } const varietyName = newCropVariety.trim() || null; const selectedPlotId = newCropPlotId || null; if (crops.some(c => c.crop_name.toLowerCase() === cropName.toLowerCase() && (c.variety || '').toLowerCase() === (varietyName || '').toLowerCase() && c.plot_id === selectedPlotId)) { setCropSaveError('This crop and variety are already recorded on this plot.'); return; } setSavingCrop(true); setCropSaveError(''); try { const {data,error} = await supabase.from('farm_crops').insert({user_id:userId,farm_id:farm.id,plot_id:selectedPlotId,crop_name:cropName,variety:varietyName,planting_date:newCropDate || null,crop_id:newCropCatalogueId || null,variety_id:newVarietyCatalogueId || null,catalogue_link_status:newCropCatalogueId ? (newVarietyCatalogueId ? 'linked' : 'linked') : 'unknown',is_active:true}).select('id,crop_name,variety,planting_date,growth_stage,plot_id,crop_id,variety_id,catalogue_link_status,created_at').single(); if(error) throw error; await recordFarmEvent({userId,farmId:farm.id,eventType:'crop_update',source:'farmer',payload:{action:'crop_registered',crop_name:cropName,variety:varietyName,planting_date:newCropDate || null}}); setCrops(current => [...current,data as CropRow]); setEvents(current => [{id:'local-'+Date.now(),event_type:'crop_update',source:'farmer',occurred_at:new Date().toISOString(),payload:{action:'crop_registered',crop_name:cropName}},...current]); setShowAddCrop(false); setNewCropName(''); setNewCropCatalogueId(''); setNewVarietyCatalogueId(''); setNewCropVariety(''); setNewCropDate(''); setNewCropPlotId(plots[0]?.id ?? ''); } catch(error) { console.error('Could not add crop:',error); setCropSaveError(error instanceof Error ? error.message : 'Could not save this crop. Please try again.'); } finally { setSavingCrop(false); } };

  return <section className="relative mx-auto min-h-screen max-w-[430px] overflow-hidden bg-[#102018] pb-8 text-[#E8F1E9]">
    <header className={`fixed inset-x-0 top-0 z-40 border-b px-4 pb-3 pt-[calc(env(safe-area-inset-top)+12px)] text-white transition-[background-color,border-color,backdrop-filter] duration-300 ${headerScrolled ? 'border-white/[0.08] bg-[#102018]/65 backdrop-blur-xl' : 'border-transparent bg-transparent backdrop-blur-0'}`}>
      <div className="mx-auto flex w-full max-w-[430px] items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2"><span className="flex h-7 w-7 items-center justify-center text-[#34A853]"><Sprout className="h-[18px] w-[18px]" strokeWidth={2.1}/></span><span className="text-[18px] font-semibold tracking-[-0.035em] text-white">Omulimi</span></div>
        <button type="button" onClick={onOpenUpdates} aria-label="Open notifications" className="relative flex h-10 w-10 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/[0.07]"><Bell className="h-[21px] w-[21px]" strokeWidth={1.7}/></button>
        <button type="button" onClick={onOpenAccount} aria-label="Open account" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.07] text-[#E8F1E9]"><span className="text-[11px] font-semibold">{(farm.label || 'F').trim().slice(0,1).toUpperCase()}</span></button>
      </div>
    </header>
    <div className="pointer-events-none absolute inset-x-0 top-0 h-[310px]">
      <img src="/My%20farm.png" alt="" className="h-full w-full object-cover object-center opacity-[0.30]"/>
      <div className="absolute inset-0 bg-gradient-to-b from-[#102018]/25 via-[#102018]/45 to-[#102018]"/>
    </div>
    <div className="relative px-4 pb-8 pt-[92px]">
      <div className={`relative transition-[opacity,transform] duration-300 ease-out ${farmIdentityVisible ? 'translate-y-0 opacity-100' : '-translate-y-3 opacity-0 pointer-events-none'}`}>
        <div className="mb-5 flex items-center justify-between">
          <div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#A3B899]">YOUR FARM SPACE</p><h1 className="mt-1 text-[27px] font-semibold tracking-[-0.04em] text-white">My Farm</h1></div>
          <button type="button" onClick={() => setFarmMenu(value => !value)} aria-expanded={farmMenu} className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-[#102018]/45 text-[#E8F1E9]"><ChevronDown className={`h-5 w-5 transition-transform ${farmMenu ? 'rotate-180' : ''}`}/></button>
        </div>
      </div>

      <div className="relative">
        <button type="button" onClick={() => setFarmMenu(value => !value)} className="flex max-w-full items-center gap-2 text-left">
          <h2 className="truncate text-[25px] font-semibold tracking-[-0.04em] text-white">{farm.label || 'My farm'}</h2>
          <ChevronDown className="h-4 w-4 shrink-0 text-[#A3B899]"/>
        </button>
        <p className="mt-1 text-[12px] text-[#D1E3D8]">{location || 'Farm location not recorded'}{size !== null ? ` · ~${size.toLocaleString()} acres` : ''}</p>
        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-[#A3B899]">
          <Map className="h-3 w-3"/>
          {isExact ? 'Exact plot' : 'Sub-county location'}
        </div>
        {farmMenu && <div className="absolute right-0 top-12 z-20 w-full max-w-[300px] overflow-hidden rounded-2xl border border-white/10 bg-[#183326] p-2 shadow-2xl">
          <p className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#A3B899]">Switch farm</p>
          {farms.map(item => <button key={item.id} type="button" onClick={() => { onSelectFarm(item); setFarmMenu(false); }} className={`flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm ${item.id === farm.id ? 'bg-white/10 text-white' : 'text-[#C9D8CC] hover:bg-white/5'}`}>
            <span className="min-w-0"><span className="block truncate font-semibold">{item.label}</span><span className="mt-0.5 block truncate text-[10px] text-[#A3B899]">{[item.subcounty, item.district.name].filter(Boolean).join(' · ')}</span></span>
            {item.id === farm.id && <Check className="h-4 w-4 text-[#4ADE80]"/>}
          </button>)}
          <button type="button" onClick={() => { setFarmMenu(false); onAddFarm(); }} className="mt-1 flex w-full items-center gap-2 border-t border-white/10 px-3 py-3 text-xs font-semibold text-[#9DD6A4]"><Plus className="h-4 w-4"/>Add farms</button>
        </div>}
      </div>

      {visibleAttention && <section className="mt-6 rounded-2xl border border-[#D6A66B]/25 bg-[#352B20]/85 p-4">
        <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-[#E5C28D]"><Bell className="h-3.5 w-3.5"/>Needs your attention</div>
        <p className="mt-2 text-[14px] font-semibold text-white">{payloadText(visibleAttention.payload, ['question', 'title', 'message']) || 'Kato needs a quick confirmation about this farm.'}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {['Yes, applied', 'Not yet', 'Skip for now'].map(answer => <button key={answer} type="button" disabled={answering} onClick={() => void answerAttention(answer)} className="rounded-full border border-white/15 bg-white/10 px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-50">{answer}</button>)}
        </div>
      </section>}

      <section className="mt-7">
        <div className="mb-3 flex items-end justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#A3B899]">GROWING ON THIS FARM</p><h3 className="mt-1 text-[19px] font-semibold text-white">My crops</h3></div><span className="text-[10px] text-[#A3B899]">{loading ? 'Loading…' : `${crops.length} active`}</span></div>
        <div className="overflow-hidden rounded-[20px] border border-white/10 bg-[#142B20]/90">
          {crops.length > 0 ? crops.map((crop, index) => <div key={crop.id} className={`px-4 py-4 ${index ? 'border-t border-white/[0.08]' : ''}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-[14px] font-semibold text-white">{crop.variety ? `${crop.variety} ${crop.crop_name}` : crop.crop_name}</p><p className="mt-1 text-[11px] text-[#B7C9BA]">{stageFor(crop)}</p></div>
              <span className="shrink-0 rounded-full bg-white/[0.07] px-2.5 py-1 text-[9px] text-[#C5D6C8]">{checkEvents.some(event => payloadText(event.payload, ['crop_name']).toLowerCase() === crop.crop_name.toLowerCase()) ? 'Crop check logged' : 'No issues reported'}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#A3B899]">
              {crop.planting_date ? <span>Planted {dateLabel(crop.planting_date)}</span> : <span>Planting date not recorded</span>}
              <span>·</span><span>{crop.planting_date || crop.growth_stage ? 'Estimate · Reported by you' : 'Reported by you'}</span>
            </div>
          </div>) : <div className="px-4 py-5"><p className="text-sm font-medium text-white">{loading ? 'Loading registered crops…' : farm.crop || 'No active crops recorded yet'}</p><p className="mt-1 text-[11px] text-[#A3B899]">{loading ? ' ' : 'Add crop details to build this farm’s crop record.'}</p></div>}
          <button type="button" onClick={() => { setCropSaveError(''); setShowAddCrop(true); }} className="flex w-full items-center justify-center gap-2 border-t border-white/[0.08] px-4 py-3.5 text-[12px] font-semibold text-[#9DD6A4]"><Plus className="h-4 w-4"/>Add crop</button>
        </div>
      </section>

      <section className="mt-7">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#A3B899]">YOUR FARM RECORDS</p>
        <h3 className="mt-1 text-[19px] font-semibold text-white">Farm record</h3>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {[
            { id: 'timeline' as const, title: 'Timeline', subtitle: 'A history of what happened on this farm', icon: Clock3, count: events.length },
            { id: 'soil' as const, title: 'Soil', subtitle: 'Soil reports and local estimates', icon: Layers3, count: soilEvents.length },
            { id: 'checks' as const, title: 'Crop checks', subtitle: 'Crop health observations and scans', icon: ClipboardCheck, count: checkEvents.length },
            { id: 'profile' as const, title: 'Farm profile', subtitle: 'Edit this farm’s details and setup', icon: Sprout, count: 0 },
          ].map(tile => <button key={tile.id} type="button" onClick={() => tile.id === 'profile' ? onEditFarm() : setActiveSheet(tile.id)} className="min-h-[112px] rounded-2xl border border-white/10 bg-[#142B20]/75 p-3.5 text-left transition-colors hover:bg-[#19382A]">
            <tile.icon className="h-[18px] w-[18px] text-[#91C89A]"/>
            <p className="mt-3 text-[13px] font-semibold text-white">{tile.title}</p>
            <p className="mt-1 text-[10px] leading-4 text-[#A3B899]">{tile.subtitle}</p>
          </button>)}
        </div>
      </section>

      <section className="mt-7">
        <div className="mb-3 flex items-center justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#A3B899]">FARM-SPECIFIC INTELLIGENCE</p><h3 className="mt-1 text-[19px] font-semibold text-white">Kato’s updates</h3></div><button type="button" onClick={onOpenUpdates} className="text-[11px] font-semibold text-[#9DD6A4]">See all</button></div>
        <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#142B20]/85">
          {updates.length ? updates.map((event, index) => <div key={event.id} className={`p-4 ${index ? 'border-t border-white/[0.08]' : ''}`}>
            <div className="flex items-start gap-2"><MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#91C89A]"/><div className="min-w-0 flex-1"><p className="text-[12px] leading-5 text-white">{payloadText(event.payload, ['message', 'summary', 'title', 'question'])}</p><div className="mt-2 flex items-center justify-between gap-2"><span className="text-[9px] text-[#A3B899]">{payloadText(event.payload, ['guidance_label', 'evidence_label']) || 'Farm intelligence'} · {dateLabel(event.occurred_at.slice(0, 10))}</span><button type="button" onClick={() => setWhyEvent(event)} className="text-[10px] font-semibold text-[#9DD6A4]">Why this?</button></div></div></div>
          </div>) : <p className="px-4 py-5 text-[11px] text-[#A3B899]">{loading ? 'Loading farm updates…' : 'No farm-specific Kato messages yet.'}</p>}
        </div>
      </section>

      <button type="button" disabled className="mt-7 flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.025] px-4 py-3 text-left opacity-65">
        <span className="flex items-center gap-2 text-[12px] text-[#A3B899]"><Map className="h-4 w-4"/>Map boundary</span>
        <span className="rounded-full border border-white/10 px-2.5 py-1 text-[9px] text-[#A3B899]">Coming soon</span>
      </button>
    </div>

    {showAddCrop && <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/65 p-0" onClick={() => setShowAddCrop(false)}>
      <div className="w-full max-w-[430px] rounded-t-[26px] border border-white/10 bg-[#142B20] px-5 pb-8 pt-4" onClick={event => event.stopPropagation()}>
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20"/>
        <div className="flex items-center justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-wider text-[#A3B899]">CURRENT FARM</p><h3 className="mt-1 text-[18px] font-semibold text-white">Add a crop</h3><p className="mt-1 text-[11px] text-[#A3B899]">Saved directly to {farm.label || 'this farm'}.</p></div><button type="button" onClick={() => setShowAddCrop(false)} className="rounded-full bg-white/10 p-2 text-white"><X className="h-4 w-4"/></button></div>
        <label className="mt-5 block text-[11px] font-semibold text-[#DCE9DE]">Crop<select value={newCropName} onChange={event => { const value = event.target.value; const match = publishedCrops.find(entry => entry.canonical_name === value); setNewCropName(value); setNewCropCatalogueId(match?.id ?? ''); setNewCropVariety(''); setNewVarietyCatalogueId(''); }} className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-white"><option value="">Choose a crop</option>{[...new Set([...publishedCrops.map(entry => entry.canonical_name), ...SUPPORTED_CROP_NAMES])].map(name => <option key={name} value={name}>{name}{publishedCrops.some(entry => entry.canonical_name === name) ? '' : ' · existing list'}</option>)}</select>{publishedCrops.length === 0 && <span className="mt-1 block text-[10px] font-normal text-[#A3B899]">Using the current crop list while the verified catalogue is being reviewed.</span>}</label>
        {publishedVarieties.length > 0 ? <label className="mt-3 block text-[11px] font-semibold text-[#DCE9DE]">Variety (optional)<select value={newVarietyCatalogueId} onChange={event => { const value = event.target.value; const match = publishedVarieties.find(entry => entry.id === value); setNewVarietyCatalogueId(value); setNewCropVariety(match?.canonical_name ?? ''); }} className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-white"><option value="">Not sure / not listed</option>{publishedVarieties.map(entry => <option key={entry.id} value={entry.id}>{entry.canonical_name}</option>)}</select>{!newVarietyCatalogueId && <input value={newCropVariety} onChange={event => setNewCropVariety(event.target.value)} placeholder="Enter another variety (optional)" className="mt-2 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-white"/>}</label> : <label className="mt-3 block text-[11px] font-semibold text-[#DCE9DE]">Variety (optional)<input value={newCropVariety} onChange={event => { setNewCropVariety(event.target.value); setNewVarietyCatalogueId(''); }} placeholder="Variety, if known" className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-white"/></label>}
        {plots.length > 1 && <label className="mt-3 block text-[11px] font-semibold text-[#DCE9DE]">Plot<select value={newCropPlotId} onChange={event => setNewCropPlotId(event.target.value)} className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-white"><option value="">No plot selected</option>{plots.map(plot => <option key={plot.id} value={plot.id}>{plot.label}</option>)}</select></label>}
        <label className="mt-3 block text-[11px] font-semibold text-[#DCE9DE]">Planting date (optional)<input type="date" value={newCropDate} onChange={event => setNewCropDate(event.target.value)} className="mt-1.5 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-white"/></label>
        {cropSaveError && <p role="alert" className="mt-3 rounded-xl bg-[#482A25] px-3 py-2 text-[11px] text-[#F2B1A6]">{cropSaveError}</p>}
        <button type="button" disabled={savingCrop} onClick={() => void saveNewCrop()} className="mt-5 w-full rounded-xl bg-[#34A853] px-4 py-3.5 text-sm font-semibold text-white disabled:opacity-50">{savingCrop ? 'Saving crop…' : 'Save crop to this farm'}</button>
      </div>
    </div>}
    {(activeSheet || whyEvent) && <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0" onClick={() => { setActiveSheet(null); setWhyEvent(null); }}>
      <div className="w-full max-w-[430px] rounded-t-[26px] border border-white/10 bg-[#142B20] px-5 pb-8 pt-4 shadow-2xl" onClick={event => event.stopPropagation()}>
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20"/>
        <div className="flex items-center justify-between"><h3 className="text-[17px] font-semibold text-white">{whyEvent ? 'Why Kato shared this' : sheetTitle}</h3><button type="button" onClick={() => { setActiveSheet(null); setWhyEvent(null); }} className="rounded-full bg-white/10 p-2 text-white"><X className="h-4 w-4"/></button></div>
        {whyEvent ? <div className="mt-4 space-y-3"><p className="text-sm text-[#E2EEE4]">{payloadText(whyEvent.payload, ['message', 'summary', 'title', 'question'])}</p><div className="rounded-xl bg-white/[0.06] p-3"><p className="text-[10px] font-semibold uppercase tracking-wider text-[#A3B899]">Evidence recorded with this update</p>{Object.entries(whyEvent.payload ?? {}).filter(([key, value]) => !['message', 'summary', 'title'].includes(key) && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')).slice(0, 8).map(([key, value]) => <p key={key} className="mt-2 text-[11px] text-[#D1E3D8]">{key.replaceAll('_', ' ')}: {String(value)}</p>)}</div></div>
          : activeSheet === 'soil' ? <div className="mt-4 max-h-[55vh] space-y-3 overflow-y-auto">{soilEvents.length ? soilEvents.map(report => <div key={report.id} className="rounded-xl bg-white/[0.055] p-3"><div className="flex items-center justify-between gap-2"><p className="text-[12px] font-semibold text-white">{report.crop} soil report</p><span className="rounded-full bg-white/10 px-2 py-1 text-[9px] text-[#A3B899]">{report.mode === 'tested' ? 'Soil tested' : 'Guided estimate'}</span></div><p className="mt-1 text-[10px] text-[#A3B899]">{dateLabel(report.created_at.slice(0,10))}</p><div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-[#D1E3D8]"><p>pH: {report.measured_ph == null ? 'Not measured' : report.measured_ph}</p><p>Texture: {report.texture}</p><p>Drainage: {report.drainage}</p></div></div>) : <p className="rounded-xl bg-white/[0.055] p-4 text-[12px] leading-5 text-[#B7C9BA]">No soil report is linked to this farm yet. A guided soil profile is an estimate based on available information; a tested report uses actual soil-test results. Omulimi will label which one you are viewing.</p>}</div>
          : <div className="mt-4 max-h-[55vh] space-y-3 overflow-y-auto">{sheetEvents.length ? sheetEvents.map(event => <div key={event.id} className="rounded-xl bg-white/[0.055] p-3"><p className="text-[12px] font-semibold text-white">{eventTitle(event)}</p><p className="mt-1 text-[10px] text-[#A3B899]">{dateLabel(event.occurred_at.slice(0, 10))} · {event.source === 'farmer' ? 'Recorded by you' : event.source === 'kato' ? 'Kato update' : event.source}</p>{payloadText(event.payload, ['notes', 'summary', 'details', 'message', 'observations']) && <p className="mt-2 text-[11px] leading-5 text-[#D1E3D8]">{payloadText(event.payload, ['notes', 'summary', 'details', 'message', 'observations'])}</p>}</div>) : <p className="rounded-xl bg-white/[0.055] p-4 text-[12px] leading-5 text-[#B7C9BA]">{activeSheet === 'checks' ? 'No crop checks have been recorded for this farm yet. When you check a crop using Omulimi’s crop-health tools, its saved observation or scan will appear here.' : 'No farm activity has been recorded yet. Crop additions, updates and other recorded farm events will appear here.'}</p>}</div>}
      </div>
    </div>}
  </section>;
}
