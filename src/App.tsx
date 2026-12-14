import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import { recordFarmEvent } from './lib/farmEvents';
import AuthScreen from './components/AuthScreen';
import FarmerIdentityReview from './components/FarmerIdentityReview';
import AccountScreen from './components/AccountScreen';
import React, { useState, useEffect, useRef } from 'react';
import { motion, useScroll, useTransform, useMotionValueEvent } from 'motion/react';
import { DEFAULT_CROP, SUPPORTED_CROP_NAMES } from './data/supportedCrops';
import { District, WeatherData, Farm } from './types';
import { fetchFarms, importLegacyFarms, loadLegacyFarms, insertFarm, updateFarm, deleteFarm, createFarm, saveFarmAssets, syncPrimaryFarmCrop, syncFarmCrops, syncFarmLivestock, saveFarmQuestionnaire, saveFarmCropDetails, type FarmQuestionnaireInput, type FarmCropDetailsInput, type FarmLivestockInput } from './data/farms';
import FarmSetup, { type FarmSetupResult } from './components/FarmSetup';
import FarmManager from './components/FarmManager';


import BottomNav, { Tab } from './components/BottomNav';
import WeatherGlyph from './components/WeatherGlyph';






import NotificationCenter from './components/NotificationCenter';
import { Loader2, AlertCircle, RefreshCw, Sprout, CloudSun, Leaf, Wrench, ChevronRight, ChevronDown, MapPin, Droplets, Sun, CloudRain, BookOpen, Satellite, UserRound, ArrowUpRight, Bell, Wind, AlertTriangle, TrendingUp } from 'lucide-react';
const WeatherDashboard = React.lazy(() => import('./components/WeatherDashboard'));
const KatoChat = React.lazy(() => import('./components/KatoChat'));
const DiseaseDetection = React.lazy(() => import('./components/DiseaseDetection'));
const SoilCalculator = React.lazy(() => import('./components/SoilCalculator'));
const CommandCentre = React.lazy(() => import('./components/CommandCentre'));
const KnowledgeCentre = React.lazy(() => import('./components/KnowledgeCentre'));
const ScreenLoader = ({ label = 'Loading Omulimi…' }: { label?: string }) => (
  <div className="flex min-h-[180px] items-center justify-center px-5 text-sm text-[#52645a]" role="status">{label}</div>
);



type ActiveFarmPlot = {
  id: string;
  farmId: string;
  label: string;
  boundary_status: 'needs_boundary' | 'mapped';
  mapping_method: 'point' | 'gps_walk' | 'manual_draw';
  centroid_latitude: number;
  centroid_longitude: number;
  centroid_source: 'farm_point' | 'phone_gps' | 'gps_walk' | 'manual_draw';
  centroid_accuracy_m: number | null;
  area_acres: number | null;
  area_hectares: number | null;
  cropName: string;
};

async function generateKatoCareGuidance(input: { farmId: string; cropName: string; districtName: string; issueName: string; confidence: number; observations: string; weatherContext: WeatherData | null; weatherDistrictName: string | null }) {
  try {
    const { data, error } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (error || !token) return null;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 28000);
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        signal: controller.signal,
        body: JSON.stringify({
          messages: [{ role: 'user', content: `Create the initial Omulimi crop-care guidance for this scan. Crop: ${input.cropName}. Selected district: ${input.districtName}. Possible issue: ${input.issueName}. Image-service match score: ${input.confidence}% (not diagnostic accuracy). Scan observations: ${input.observations}. Provide the structured crop-care plan using your required headings. Prioritise symptom verification, safe immediate actions, locally verifiable treatment options, justified soil/fertiliser guidance only, and a practical inspection timeline. Do not claim the diagnosis is confirmed or invent chemical products, rates or label directions.` }],
          farmId: input.farmId,
          cropName: input.cropName,
          districtName: input.districtName,
          weatherContext: input.weatherContext,
          weatherDistrictName: input.weatherDistrictName
        })
      });
      if (!response.ok || !response.body) {
        const details = await response.text().catch(() => '');
        console.warn('Kato initial care guidance request failed:', response.status, details.slice(0, 500));
        return null;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let answer = '';
      let completed = false;
      const consume = (line: string) => {
        if (!line.trim()) return;
        const event = JSON.parse(line) as { text?: string; done?: boolean; error?: string };
        if (event.error) throw new Error(event.error);
        if (typeof event.text === 'string') answer += event.text;
        if (event.done) completed = true;
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) consume(line);
      }
      buffer += decoder.decode();
      if (buffer.trim()) consume(buffer);
      return completed && answer.trim() ? answer.trim() : null;
    } finally {
      window.clearTimeout(timeout);
    }
  } catch (error) {
    console.warn('Kato could not generate the initial saved care guidance:', error);
    return null;
  }
}

function BrandHeader({ onOpenAccount, onOpenUpdates }: { onOpenAccount: () => void; onOpenUpdates: () => void }) {
  return <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0E2319] px-4 py-3 text-white sm:px-5">
    <div className="mx-auto flex w-full max-w-3xl items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#183526] text-[#34A853]"><Sprout className="h-[18px] w-[18px]" strokeWidth={2.1}/></span><span className="text-[18px] font-semibold tracking-[-0.035em] text-white">Omulimi</span></div>
        <span className="pl-9 text-[10px] leading-4 text-[#A3B899]">One intelligence. Every farmer.</span>
      </div>
      <button type="button" onClick={onOpenUpdates} aria-label="Open notifications" className="relative flex h-10 w-10 items-center justify-center rounded-full text-white/90 hover:bg-white/[0.06]"><Bell className="h-[21px] w-[21px]" strokeWidth={1.7}/></button>
      <button type="button" onClick={onOpenAccount} aria-label="Open account" className="flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.12] bg-[#183526] text-[#DCE8DD]"><UserRound className="h-[19px] w-[19px]" strokeWidth={1.7}/></button>
    </div>
  </header>;
}

function HomeDashboard({farm, farmerName, weather, weatherLocationLabel, loading, onOpenWeather, onOpenDistrict, onOpenKato, onOpenUpdates, onOpenAccount}: {
  farm: Farm; farmerName: string; weather: WeatherData | null; weatherLocationLabel: string | null; loading: boolean;
  onOpenWeather: () => void; onOpenDistrict: () => void; onOpenKato: () => void; onOpenUpdates: () => void; onOpenAccount: () => void;
}) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning,' : hour < 17 ? 'Good afternoon,' : 'Good evening,';
  const location = [farm.subcounty, farm.district.name].filter(Boolean).join(', ');
  const forecast = weather?.daily?.slice(0, 5) ?? [];
  const dayLabel = (date: string, index: number) => index === 0 ? 'Today' : new Date(date + 'T12:00:00').toLocaleDateString('en', { weekday: 'short' });
  const rainChance = forecast[0]?.precipitationProbability;
  const wind = weather?.current?.windSpeed;
  const temp = weather?.current?.temperature;
  const farmer = farmerName?.trim() || 'Farmer';
  const [selectedForecast, setSelectedForecast] = useState(0);
  const [greetingVisible, setGreetingVisible] = useState(true);
  const activeForecast = forecast[selectedForecast] ?? forecast[0];
  const activeDayLabel = activeForecast ? dayLabel(activeForecast.date, selectedForecast) : 'Today';
  const activeWeatherCode = activeForecast?.weatherCode ?? weather?.current.weatherCode ?? 0;
  const activeCondition = activeWeatherCode === 0 ? 'Clear skies'
    : [1, 2].includes(activeWeatherCode) ? 'Partly cloudy'
    : activeWeatherCode === 3 ? 'Overcast'
    : [45, 48].includes(activeWeatherCode) ? 'Foggy'
    : [51, 53, 55, 61, 63, 65, 80, 81, 82].includes(activeWeatherCode) ? 'Rain expected'
    : [95, 96, 99].includes(activeWeatherCode) ? 'Thunderstorm risk'
    : 'Local forecast';
  const displayedTemp = selectedForecast === 0 ? temp : activeForecast?.maxTemp;
  const displayedRain = activeForecast?.precipitationProbability ?? rainChance;
  const displayedWind = activeForecast?.windSpeedMax ?? wind;
  const cropLabel = farm.crop?.trim() || 'your crops';
  const heroRef = useRef<HTMLElement | null>(null);
  const { scrollY } = useScroll();
  const previousScrollY = useRef(0);
  useMotionValueEvent(scrollY, 'change', (latest) => {
    const previous = previousScrollY.current;
    if (latest < 24) setGreetingVisible(true);
    else if (latest > previous + 1) setGreetingVisible(false);
    else if (latest < previous - 1) setGreetingVisible(true);
    previousScrollY.current = latest;
  });
  const heroY = useTransform(scrollY, [0, 310], [0, 124]);
  const heroOpacity = useTransform(scrollY, [0, 280], [1, 0.2]);
  const headerBackground = useTransform(scrollY, [0, 48], ['rgba(14,35,25,0)', 'rgba(14,35,25,0.58)']);
  const headerBorder = useTransform(scrollY, [0, 48], ['rgba(255,255,255,0)', 'rgba(255,255,255,0.08)']);
  const headerBlur = useTransform(scrollY, [0, 48], ['blur(0px)', 'blur(16px)']);
  const contentY = useTransform(scrollY, [0, 310], [12, 0]);
  const reveal = { hidden: { opacity: 0, y: 18 }, visible: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } } };
  return <div className="min-h-[calc(100dvh-76px)] bg-[#0E2319] pb-8 text-white">
    <motion.header style={{ backgroundColor: headerBackground, borderColor: headerBorder, backdropFilter: headerBlur, WebkitBackdropFilter: headerBlur }} className="fixed inset-x-0 top-0 z-50 border-b border-transparent px-4 pb-3 pt-[calc(env(safe-area-inset-top)+12px)] text-white sm:px-5">
      <div className="mx-auto flex w-full max-w-3xl items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center text-[#34A853]"><Sprout className="h-[18px] w-[18px]" strokeWidth={2.1}/></span><span className="text-[18px] font-semibold tracking-[-0.035em] text-white">Omulimi</span></div>
          <span className="pl-9 text-[10px] leading-4 text-[#D1DDD6]">One intelligence. Every farmer.</span>
        </div>
        <motion.button whileTap={{scale:0.96}} type="button" onClick={onOpenUpdates} aria-label="Open notifications" className="relative flex h-10 w-10 items-center justify-center rounded-full text-white"><Bell className="h-[21px] w-[21px]" strokeWidth={1.7}/></motion.button>
        <motion.button whileTap={{scale:0.96}} type="button" onClick={onOpenAccount} aria-label="Open farmer account" className="relative flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border-2 border-white/70 bg-[#284737] text-white"><UserRound className="h-[19px] w-[19px]"/><span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[#0E2319] bg-[#34A853]"/></motion.button>
      </div>
    </motion.header>
    <section ref={heroRef} className="relative isolate h-[310px] overflow-hidden">
      <motion.div animate={{opacity:greetingVisible?1:0,y:greetingVisible?0:-10}} transition={{duration:0.22,ease:'easeOut'}} aria-hidden={!greetingVisible} className="pointer-events-auto absolute left-4 right-4 top-[calc(env(safe-area-inset-top)+88px)] z-10 mx-auto max-w-3xl sm:left-5 sm:right-5">
        <p className="text-[17px] font-medium leading-6 text-[#E6EFEA]">{greeting}</p>
        <h1 className="relative mt-1 inline-block text-[34px] font-bold leading-[1.12] tracking-[-0.04em] text-white">{farmer}<svg className="absolute -bottom-2 left-0 h-3 w-full" viewBox="0 0 240 12" preserveAspectRatio="none" aria-hidden="true"><path d="M2 8 C48 1, 88 12, 136 5 S202 3,238 6" fill="none" stroke="#34A853" strokeWidth="2.5" strokeLinecap="round"/></svg></h1>
        <motion.button whileTap={{scale:0.96}} type="button" onClick={onOpenDistrict} tabIndex={greetingVisible?0:-1} className="mt-3 inline-flex max-w-full items-center gap-2 rounded-full border border-white/[0.18] bg-[#0E2319]/55 px-4 py-2 text-left text-[14px] font-medium text-white"><MapPin className="h-4 w-4 shrink-0 text-[#34A853]"/><span className="truncate">{location || farm.district.name}</span><ChevronDown className="h-3.5 w-3.5 shrink-0"/></motion.button>
      </motion.div>
      <motion.img style={{y:heroY,opacity:heroOpacity}} src="/farm-background.webp" alt="Green agricultural hills in Uganda" className="absolute inset-0 -z-20 h-[calc(100%+124px)] w-full object-cover object-center will-change-transform"/>
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,rgba(14,35,25,0.55)_0%,rgba(14,35,25,0.15)_45%,#0E2319_100%)]"/>
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#0E2319]/45 via-transparent to-[#0E2319]/10"/>

    </section>
    <motion.div style={{y:contentY}} className="mx-auto flex max-w-3xl flex-col gap-4 px-4 sm:px-5 will-change-transform">
      <section className="-mt-1 rounded-[18px] border border-white/[0.08] bg-[#142F22] p-4">
        <div className="flex items-center justify-between gap-3"><span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#A3B899]">Farm weather</span><motion.button whileTap={{scale:0.96}} type="button" onClick={onOpenWeather} className="text-[13px] font-medium text-[#D1DDD6]">Full forecast ↗</motion.button></div>
        <div className="mt-4 flex items-center gap-3">
          {weather ? <WeatherGlyph code={selectedForecast === 0 ? weather.current.weatherCode : activeWeatherCode} size="lg"/> : <CloudSun className="h-12 w-12 shrink-0 text-[#E5B95B]"/>}
          <div className="min-w-0 flex-1"><p className="text-[42px] font-bold leading-none tracking-[-0.045em] text-white">{loading ? '—' : displayedTemp != null ? Math.round(displayedTemp) + '°C' : '—'}</p><p className="mt-2 text-[12px] text-[#A3B899]">{loading ? 'Updating farm forecast' : selectedForecast === 0 ? (weather ? 'Current farm conditions' : 'Forecast unavailable') : activeCondition + ' · ' + activeDayLabel}</p></div>
          <div className="h-[68px] w-px bg-white/[0.08]"/>
          <div className="min-w-[105px] space-y-3 pl-1">
            <div className="flex items-center gap-2"><Droplets className="h-4 w-4 shrink-0 text-[#58A6FF]"/><div><p className="text-[13px] font-semibold text-white">{displayedRain != null ? Math.round(displayedRain) + '%' : '—'}</p><p className="text-[11px] text-[#A3B899]">Rain chance</p></div></div>
            <div className="flex items-center gap-2"><Wind className="h-4 w-4 shrink-0 text-[#4ADE80]"/><div><p className="text-[13px] font-semibold text-white">{displayedWind != null ? Math.round(displayedWind) + ' km/h' : '—'}</p><p className="text-[11px] text-[#A3B899]">Max wind</p></div></div>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-2 border-y border-white/[0.08] py-3"><span className="text-[13px] text-[#A3B899]">{weatherLocationLabel || location || farm.district.name}</span><motion.button whileTap={{scale:0.96}} type="button" onClick={onOpenKato} className="rounded-full border border-white/[0.14] bg-white/[0.08] px-3.5 py-2 text-[12px] font-semibold text-white">Ask Kato →</motion.button></div>
        <div className="grid grid-cols-5 pt-3">
          {forecast.length ? forecast.map((day,index)=><button type="button" aria-pressed={selectedForecast===index} onClick={()=>setSelectedForecast(index)} key={day.date} className="relative flex min-w-0 flex-col items-center gap-1.5 pb-2 pt-1"><span className={'text-[11px] font-medium '+(selectedForecast===index?'text-white':'text-[#A3B899]')}>{dayLabel(day.date,index)}</span><WeatherGlyph code={day.weatherCode} size="sm"/><span className="whitespace-nowrap text-[12px] font-semibold text-white">{Math.round(day.maxTemp)}°<span className="ml-1 font-normal text-[#8FA395]">{Math.round(day.minTemp)}°</span></span>{selectedForecast===index&&<motion.span layoutId="forecast-underline" className="absolute bottom-0 left-1 right-1 h-[2.5px] rounded-full bg-[#34A853]" transition={{type:'spring',stiffness:400,damping:32}}/>}</button>) : ['Today','Tue','Wed','Thu','Fri'].map(day=><div key={day} className="flex flex-col items-center gap-1.5 pb-2 pt-1"><span className="text-[11px] text-[#A3B899]">{day}</span><span className="h-6 w-6 rounded-full bg-white/[0.06]"/><span className="text-[12px] text-[#8FA395]">—</span></div>)}
        </div>
      </section>
      <motion.section variants={reveal} initial="hidden" whileInView="visible" viewport={{once:true,amount:0.2}} className="flex items-center gap-3 rounded-[18px] border border-white/[0.08] bg-[#142F22] p-4">
        <motion.div animate={{y:[-2,2,-2]}} transition={{duration:4,repeat:Infinity,ease:'easeInOut'}} className="flex w-[96px] shrink-0 items-center justify-center"><img src="/kato-mascot.png" alt="Kato, Omulimi's farm assistant" className="h-auto max-h-[118px] w-[96px] object-contain"/></motion.div>
        <div className="min-w-0 flex-1">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-[#D1DDD6]"><Sprout className="h-3 w-3 text-[#34A853]"/> Kato's Insight</div>
          <p className="mt-2 text-[15px] font-semibold leading-[1.3] text-white">Your farm intelligence, in one conversation.</p>
          <p className="mt-1.5 text-[12px] leading-[1.4] text-[#A3B899]">{activeForecast ? cropLabel + ' · ' + activeDayLabel + ': ' + activeCondition.toLowerCase() + '.' : 'Ask Kato to review the local outlook for ' + cropLabel + '.'}</p>
          <motion.button whileTap={{scale:0.96}} type="button" onClick={onOpenKato} className="mt-3 rounded-full border border-white/[0.14] bg-white/[0.08] px-3.5 py-2 text-[12px] font-semibold text-white">Ask Kato →</motion.button>
        </div>
      </motion.section>
      <div className="grid grid-cols-2 gap-3">
        <motion.button variants={reveal} initial="hidden" whileInView="visible" viewport={{once:true,amount:0.2}} whileTap={{scale:0.96}} type="button" onClick={onOpenUpdates} className="group overflow-hidden rounded-[16px] border border-[rgba(217,98,86,0.28)] bg-[#2B211E] p-3 text-left">
          <div className="flex min-h-5 items-center gap-1.5 text-[12px] font-semibold text-[#E07A6C]"><AlertTriangle className="h-4 w-4"/> Farm watch</div>
          <p className="mt-2 min-h-[38px] text-[14px] font-semibold leading-[1.3] text-white">Risk alerts for your farm</p>
          <div className="mt-2 h-[88px] overflow-hidden rounded-[10px] bg-[#183526]"><img src="/crop-alert.webp" alt="Close-up of a maize leaf showing crop symptoms" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"/></div>
          <span className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-[#E07A6C]">View updates <ChevronRight className="h-3.5 w-3.5"/></span>
        </motion.button>
        <motion.button variants={reveal} initial="hidden" whileInView="visible" viewport={{once:true,amount:0.2}} transition={{...reveal.visible.transition,delay:0.08}} whileTap={{scale:0.96}} type="button" onClick={onOpenUpdates} className="group overflow-hidden rounded-[16px] border border-[rgba(163,184,153,0.22)] bg-[#232B1E] p-3 text-left">
          <div className="flex min-h-5 items-center gap-1.5 text-[12px] font-semibold text-[#C9C27A]"><TrendingUp className="h-4 w-4"/> Opportunity radar</div>
          <p className="mt-2 min-h-[38px] text-[14px] font-semibold leading-[1.3] text-white">Relevant market and farming opportunities</p>
          <div className="mt-2 h-[88px] overflow-hidden rounded-[10px] bg-[#183526]"><img src="/farm-opportunity.webp" alt="Golden maize ears on sunlit stalks" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"/></div>
          <span className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-[#C9C27A]">Explore updates <ChevronRight className="h-3.5 w-3.5"/></span>
        </motion.button>
      </div>
    </motion.div>
  </div>;
}
function FarmOverview({ farm, onManage }: { farm: Farm; onManage: () => void }) {
  const location = [farm.subcounty, farm.district.name].filter(Boolean).join(', ');
  return <section className="mx-auto max-w-3xl px-4 py-7 text-[#edf4ed] sm:px-6">
    <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#9acb82]">YOUR FARM PROFILE</p>
    <h1 className="mt-2 text-3xl font-semibold tracking-[-0.04em]">My Farm</h1>
    <div className="mt-6 overflow-hidden rounded-[26px] border border-white/10 bg-[#10251b]">
      <div className="relative h-36"><img src="/farm-background.webp" alt="" className="h-full w-full object-cover opacity-70"/><div className="absolute inset-0 bg-gradient-to-t from-[#10251b] to-transparent"/><div className="absolute bottom-4 left-4"><p className="text-xs text-white/70">{location}</p><h2 className="mt-1 text-xl font-semibold text-white">{farm.label || 'My farm'}</h2></div></div>
      <div className="grid grid-cols-2 gap-3 p-4">
        <div className="rounded-2xl bg-white/5 p-3"><p className="text-[10px] uppercase tracking-wider text-[#8ea899]">Primary crop</p><p className="mt-1 text-base font-semibold text-white">{farm.crop || 'Not recorded'}</p></div>
        <div className="rounded-2xl bg-white/5 p-3"><p className="text-[10px] uppercase tracking-wider text-[#8ea899]">Farm location</p><p className="mt-1 text-sm font-semibold text-white">{location || 'Not recorded'}</p></div>
      </div>
      <button type="button" onClick={onManage} className="mx-4 mb-4 flex w-[calc(100%-2rem)] items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-semibold text-[#d9ebd6]">Manage farm records <ArrowUpRight className="h-4 w-4"/></button>
    </div>
    <p className="mt-4 text-xs leading-5 text-[#8ea899]">Your registered crops, livestock, farm activities and history are kept together here.</p>
  </section>;
}

function IntelligenceHub({ onWeather, onDisease, onSoil, onKnowledge }: { onWeather: () => void; onDisease: () => void; onSoil: () => void; onKnowledge: () => void }) {
  const items = [
    { title: 'Weather intelligence', detail: 'Forecasts for your selected farm', icon: CloudSun, action: onWeather },
    { title: 'Crop health', detail: 'Review crop symptoms and scans', icon: Leaf, action: onDisease },
    { title: 'Soil intelligence', detail: 'Understand soil conditions', icon: Sprout, action: onSoil },
    { title: 'Farming knowledge', detail: 'Practical guides and learning resources', icon: BookOpen, action: onKnowledge },
  ];
  return <section className="mx-auto max-w-3xl px-4 py-7 text-[#edf4ed] sm:px-6">
    <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#9acb82]">AGRICULTURAL INTELLIGENCE</p><h1 className="mt-2 text-3xl font-semibold tracking-[-0.04em]">Intelligence</h1>
    <p className="mt-2 text-sm leading-6 text-[#9aafa2]">Tools and evidence that help you understand what is happening across your farm.</p>
    <div className="mt-6 grid gap-3 sm:grid-cols-2">{items.map(item => { const Icon=item.icon; return <button key={item.title} type="button" onClick={item.action} className="flex min-h-[112px] items-center gap-4 rounded-[22px] border border-white/10 bg-[#10251b] p-4 text-left transition hover:border-[#8fc779]/50"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#234b32] text-[#b5e58c]"><Icon className="h-5 w-5"/></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-white">{item.title}</span><span className="mt-1 block text-xs leading-5 text-[#9aafa2]">{item.detail}</span></span><ChevronRight className="h-4 w-4 shrink-0 text-[#81998b]"/></button>; })}</div>
  </section>;
}

function AuthenticatedApp({ userId }: { userId: string }) {
  const [farms, setFarms] = useState<Farm[]>([]);
  const [farmSyncError, setFarmSyncError] = useState<string | null>(null);
  const [farmSetupMode, setFarmSetupMode] = useState<'initial' | 'add' | 'recapture' | null>(null);
  const [farmSetupTargetId, setFarmSetupTargetId] = useState<string | null>(null);
  const [farmSetupInitialCrops, setFarmSetupInitialCrops] = useState<string[]>([]);
  const [farmSetupInitialLivestock, setFarmSetupInitialLivestock] = useState<FarmLivestockInput[]>([]);
  const [farmSetupInitialQuestionnaire, setFarmSetupInitialQuestionnaire] = useState<FarmQuestionnaireInput | undefined>(undefined);
  const [farmSetupInitialCropDetails, setFarmSetupInitialCropDetails] = useState<FarmCropDetailsInput[]>([]);
  const [farmSetupInitialFarmSizeAcres, setFarmSetupInitialFarmSizeAcres] = useState<number | null>(null);
  const [farmSetupInitialBiggestChallenge, setFarmSetupInitialBiggestChallenge] = useState<string | null>(null);
  const [showFarmManager, setShowFarmManager] = useState(false);
  const [farmSaveNotice, setFarmSaveNotice] = useState('');
  const [activePlot, setActivePlot] = useState<ActiveFarmPlot | null>(null);
  const [activeFarmId, setActiveFarmId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('home');
  const [pendingKatoQuestion, setPendingKatoQuestion] = useState<string | null>(null);
  const [weatherData, setWeatherData] = useState<WeatherData | null>(null);
  const [weatherFarmId, setWeatherFarmId] = useState<string | null>(null);
  const [weatherLocationLabel, setWeatherLocationLabel] = useState<string | null>(null);
  const weatherRequestId = useRef(0);
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [comingSoon, setComingSoon] = useState<{title:string;description:string}|null>(null);
  const [showSoilCalculator, setShowSoilCalculator] = useState(false);
  const [showKnowledgeCentre, setShowKnowledgeCentre] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [farmerName, setFarmerName] = useState('');
  const [identityStatus, setIdentityStatus] = useState<'loading' | 'review' | 'confirmed' | 'error'>('loading');
  const [identityCheckError, setIdentityCheckError] = useState('');

  const checkFarmerIdentity = async () => {
    setIdentityStatus('loading');
    setIdentityCheckError('');
    const { data, error } = await supabase.rpc('get_my_farmer_identity');
    if (error) {
      console.error('Could not check farmer identity confirmation:', error);
      setIdentityCheckError('We could not verify your farmer identity status. Your existing farm records have not been changed. Please try again.');
      setIdentityStatus('error');
      return;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      setIdentityCheckError('We could not find a farmer profile linked to this account. Please contact your cooperative for help.');
      setIdentityStatus('error');
      return;
    }
    setIdentityStatus(row.identity_confirmed_at ? 'confirmed' : 'review');
  };

  useEffect(() => {
    void checkFarmerIdentity();
  }, [userId]);

  useEffect(() => {
    const openKatoFromInbox = (event: Event) => {
      const detail = (event as CustomEvent<{ question?: string }>).detail;
      setPendingKatoQuestion(detail?.question || 'Give me an update on my farm and what I should focus on next.');
      setActiveTab('kato');
    };
    window.addEventListener('omulimi:open-kato', openKatoFromInbox);
    return () => window.removeEventListener('omulimi:open-kato', openKatoFromInbox);
  }, []);



  useEffect(() => {
    let cancelled = false;
    const loadFarmerName = async () => {
      const { data, error } = await supabase.rpc('get_my_farmer_account');
      if (cancelled || error) return;
      const row = Array.isArray(data) ? data[0] : null;
      if (row && typeof row.full_name === 'string') {
        const fullName = row.full_name.trim();
        if (fullName) setFarmerName(fullName);
      }
    };
    void loadFarmerName();
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/command?view=public-config', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : { announcement: '' })
      .then(data => { if (!cancelled && typeof data.announcement === 'string') setAnnouncement(data.announcement); })
      .catch(() => { if (!cancelled) setAnnouncement(''); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const initialiseFarms = async () => {
      try {
        let saved = await fetchFarms(userId);
        if (saved.length === 0) {
          await importLegacyFarms(userId);
          saved = await fetchFarms(userId);
        }
        if (saved.length === 0) {
          if (!cancelled) setFarmSetupMode('initial');
          saved = [];
        }
        if (cancelled) return;
        const normalized = saved.map(farm => SUPPORTED_CROP_NAMES.includes(farm.crop) ? farm : { ...farm, crop: DEFAULT_CROP });
        setFarms(normalized);
        for (const farm of normalized) {
          if (!saved.find(item => item.id === farm.id && item.crop === farm.crop)) void updateFarm(userId, farm).catch(error => console.warn('Could not update an older unsupported crop selection:', error));
        }
        setActiveFarmId(normalized[0]?.id ?? null);
        setFarmSyncError(null);
      } catch (error) {
        console.error('Farm cloud sync error:', error);
        if (cancelled) return;
        const legacy = loadLegacyFarms(userId);
        const fallback = legacy.map(farm => SUPPORTED_CROP_NAMES.includes(farm.crop) ? farm : { ...farm, crop: DEFAULT_CROP });
        setFarms(fallback);
        setActiveFarmId(fallback[0]?.id ?? null);
        setFarmSyncError('Your farm information could not sync. Check your connection and reload to try again.');
      }
    };
    void initialiseFarms();
    return () => { cancelled = true; };
  }, [userId]);

  const activeFarm=farms.find(f=>f.id===activeFarmId)||farms[0];
  const hasSavedFarmLocation = activeFarm?.locationSource === 'phone_gps' || activeFarm?.locationSource === 'administrative_area';
  const selectedActivePlot=activePlot?.farmId===activeFarm?.id ? activePlot : null;
  useEffect(()=>{
    if(!activeFarmId){setActivePlot(null);return;}
    let cancelled=false;
    const loadActivePlot=async()=>{
      const {data:plots,error}=await supabase.from('farm_plots')
        .select('id,label,boundary_status,mapping_method,centroid_latitude,centroid_longitude,centroid_source,centroid_accuracy_m,area_acres,area_hectares')
        .eq('farm_id',activeFarmId).eq('user_id',userId).order('created_at',{ascending:true});
      if(cancelled)return;
      if(error||!plots?.length){setActivePlot(null);return;}
      const selected=plots[0];
      const {data:crops}=await supabase.from('farm_crops').select('crop_name')
        .eq('farm_id',activeFarmId).eq('user_id',userId).eq('plot_id',selected.id).eq('is_active',true)
        .order('created_at',{ascending:true});
      if(cancelled)return;
      setActivePlot({
        id:selected.id,farmId:activeFarmId,label:selected.label,boundary_status:selected.boundary_status,
        mapping_method:selected.mapping_method,centroid_latitude:Number(selected.centroid_latitude),
        centroid_longitude:Number(selected.centroid_longitude),
        centroid_source:selected.centroid_source,centroid_accuracy_m:selected.centroid_accuracy_m===null?null:Number(selected.centroid_accuracy_m),
        area_acres:selected.area_acres===null?null:Number(selected.area_acres),
        area_hectares:selected.area_hectares===null?null:Number(selected.area_hectares),
        cropName:crops?.[0]?.crop_name || activeFarm?.crop || DEFAULT_CROP,
      });
    };
    void loadActivePlot();
    return ()=>{cancelled=true;};
  },[activeFarmId,userId]);

  const fetchWeather=async(farm:Farm)=>{
    const requestId=++weatherRequestId.current;
    setLoadingWeather(true); setWeatherError(null); setWeatherData(null); setWeatherFarmId(null); setWeatherLocationLabel(null);
    try {
      const {data:{session},error:sessionError}=await supabase.auth.getSession();
      if(sessionError||!session) throw new Error('Please sign in again to view weather.');
      const headers={Authorization:`Bearer ${session.access_token}`};
      const contextResponse=await fetch(`/api/farm-context?farmId=${encodeURIComponent(farm.id)}`,{headers,cache:'no-store'});
      if(contextResponse.status===401) throw new Error('Your session has expired. Please sign in again.');
      if(!contextResponse.ok) throw new Error('Could not load this farm’s saved location.');
      const context=await contextResponse.json() as {farm?:{latitude?:number;longitude?:number;location_source?:string;village?:string|null;subcounty?:string|null;district_name?:string|null}};
      const savedFarm=context.farm;
      const hasSavedFarmCoordinates = savedFarm?.location_source !== 'legacy_district' &&
        Number.isFinite(savedFarm?.latitude) && Number.isFinite(savedFarm?.longitude);
      const latitude = hasSavedFarmCoordinates ? Number(savedFarm.latitude) : farm.district.latitude;
      const longitude = hasSavedFarmCoordinates ? Number(savedFarm.longitude) : farm.district.longitude;
      if(!Number.isFinite(latitude)||!Number.isFinite(longitude)) throw new Error('This farm does not have valid weather coordinates yet.');
      const weatherParams=new URLSearchParams({latitude:String(latitude),longitude:String(longitude)});
      if(savedFarm?.subcounty?.trim()) weatherParams.set('subcounty',savedFarm.subcounty.trim());
      if(savedFarm?.district_name||farm.district.name) weatherParams.set('district',savedFarm?.district_name||farm.district.name);
      if(savedFarm?.village?.trim()) weatherParams.set('village',savedFarm.village.trim());
      const response=await fetch(`/api/weather?${weatherParams.toString()}`,{headers});
      if(response.status===401) throw new Error('Your session has expired. Please sign in again.');
      if(!response.ok) throw new Error('Failed to retrieve weather forecast.');
      const result=await response.json() as WeatherData & {locationLabel?:string};
      if(requestId!==weatherRequestId.current) return;
      setWeatherData(result); setWeatherFarmId(farm.id);
      setWeatherLocationLabel(result.locationLabel || (savedFarm?.subcounty ? 'Sub-county forecast' : 'District-centre forecast'));
    } catch(err:unknown) {
      if(requestId!==weatherRequestId.current) return;
      console.error('Weather fetch error:',err);
      setWeatherError(err instanceof Error?err.message:'Unable to connect to weather services. Please try again.');
    } finally { if(requestId===weatherRequestId.current) setLoadingWeather(false); }
  };
  useEffect(()=>{if(activeFarm) void fetchWeather(activeFarm);},[activeFarm?.id,activeFarm?.latitude,activeFarm?.longitude,activeFarm?.locationSource,activeFarm?.village,activeFarm?.subcounty,activeFarm?.district.latitude,activeFarm?.district.longitude]);

  const handleAddFarm=()=>{setFarmSaveNotice('');setShowFarmManager(false);setFarmSetupMode('add');};
  const handleSaveFarmSetup=async(result:FarmSetupResult)=>{
    const crop=result.crops[0] || DEFAULT_CROP;
    const existingTarget = farmSetupMode === 'recapture' && farmSetupTargetId
      ? farms.find(item => item.id === farmSetupTargetId) ?? null
      : null;
    const farm:Farm={
      ...createFarm(result.district,crop,farms.length),
      label:result.label,
      farmerRole:result.farmerRole,
      latitude:result.latitude,
      longitude:result.longitude,
      locationAccuracyM:null,
      locationSource:'administrative_area',
      locationCapturedAt:null,
      districtUnitId:result.districtUnitId,
      subcountyUnitId:result.subcountyUnitId,
      parishUnitId:result.parishUnitId,
      villageUnitId:null,
      locationLabel:result.locationLabel,
      village:result.village,
      parish:result.parish,
      subcounty:result.subcounty,
      farmSizeAcres:result.farmSizeAcres,
      biggestChallenge:result.biggestChallenge,
      locationVerificationStatus:result.locationVerificationStatus,
    };
    let savedFarm:Farm;
    if(farmSetupMode==='initial'||farmSetupMode==='add'){
      savedFarm=await insertFarm(userId,farm);
      try {
        await saveFarmAssets(userId,savedFarm.id,result.crops,result.livestock,null);
        await saveFarmQuestionnaire(userId,savedFarm.id,result.farmQuestionnaire);
        await saveFarmCropDetails(userId,savedFarm.id,null,result.cropDetails);
        // Capture the farmer's starting crop/livestock baseline in the append-only memory timeline.
        const memoryWrites = [
          recordFarmEvent({
            userId, farmId: savedFarm.id, eventType: 'crop_update', source: 'farmer',
            payload: {
              action: 'farm_registration',
              crop_names: result.crops.slice(0, 12),
              crop_details_summary: result.cropDetails.slice(0, 8).map(item => [item.cropName, item.variety ? `variety ${item.variety}` : null, item.plantingDate ? `planted ${item.plantingDate}` : null, item.growthStage ? `stage ${item.growthStage}` : null, item.areaSharePercent === null ? null : `${item.areaSharePercent}% area`, item.inputSource ? `input ${item.inputSource}` : null, item.fertiliserManureApplied ? `fertiliser/manure: ${item.fertiliserManureApplied}` : null].filter(Boolean).join('; ')).join(' | '),
              change_summary: 'Initial registered crop records for this farm.',
            },
          }),
          ...(result.livestock.length ? [recordFarmEvent({
            userId, farmId: savedFarm.id, eventType: 'livestock_update', source: 'farmer',
            payload: {
              action: 'farm_registration',
              livestock_species: result.livestock.slice(0, 12).map(item => item.species),
              livestock_summary: result.livestock.slice(0, 8).map(item => [item.species, item.animalCount === null ? null : `count ${item.animalCount}`, item.cattleStatus ? `status ${item.cattleStatus}` : null, item.ageGroup ? `age ${item.ageGroup}` : null, item.vaccinatedThisYear === null ? null : `vaccinated this year: ${item.vaccinatedThisYear ? 'yes' : 'no'}`, item.vaccinationDetails ? `vaccination details: ${item.vaccinationDetails}` : null].filter(Boolean).join('; ')).join(' | '),
              change_summary: 'Initial registered livestock records for this farm.',
            },
          })] : []),
        ];
        await Promise.all(memoryWrites);
      } catch(error) {
        await deleteFarm(userId,savedFarm.id).catch(()=>undefined);
        throw error;
      }
      setFarms(current=>[...current,savedFarm]);
    } else if(farmSetupMode==='recapture'&&farmSetupTargetId){
      const target=existingTarget;
      if(!target) throw new Error('Could not find the farm to update. Please reload and try again.');
      savedFarm=await updateFarm(userId,{
        ...target,
        label:result.label,
        district:result.district,
        crop,
        latitude:result.latitude,
        longitude:result.longitude,
        locationAccuracyM:null,
        locationSource:'administrative_area',
        locationCapturedAt:null,
        locationLabel:result.locationLabel,
        village:result.village,
        parish:result.parish,
        subcounty:result.subcounty,
        districtUnitId:result.districtUnitId,
        subcountyUnitId:result.subcountyUnitId,
        parishUnitId:null,
        villageUnitId:null,
        farmSizeAcres:result.farmSizeAcres,
        biggestChallenge:result.biggestChallenge,
        locationVerificationStatus:result.locationVerificationStatus,
        farmerRole:result.farmerRole,
      });
      await syncFarmCrops(userId,savedFarm.id,result.crops,null);
      await syncFarmLivestock(userId,savedFarm.id,result.livestock);
      await saveFarmQuestionnaire(userId,savedFarm.id,result.farmQuestionnaire);
      await saveFarmCropDetails(userId,savedFarm.id,null,result.cropDetails);
      // Keep a dated snapshot whenever the farmer edits the farm's registered assets.
      const memoryWrites = [
        recordFarmEvent({
          userId, farmId: savedFarm.id, eventType: 'crop_update', source: 'farmer',
          payload: {
            action: 'farm_records_updated',
            crop_names: result.crops.slice(0, 12),
            crop_details_summary: result.cropDetails.slice(0, 8).map(item => [item.cropName, item.variety ? `variety ${item.variety}` : null, item.plantingDate ? `planted ${item.plantingDate}` : null, item.growthStage ? `stage ${item.growthStage}` : null, item.areaSharePercent === null ? null : `${item.areaSharePercent}% area`, item.inputSource ? `input ${item.inputSource}` : null, item.fertiliserManureApplied ? `fertiliser/manure: ${item.fertiliserManureApplied}` : null].filter(Boolean).join('; ')).join(' | '),
            change_summary: 'Farmer updated the registered crop records.',
          },
        }),
        ...(result.livestock.length ? [recordFarmEvent({
          userId, farmId: savedFarm.id, eventType: 'livestock_update', source: 'farmer',
          payload: {
            action: 'farm_records_updated',
            livestock_species: result.livestock.slice(0, 12).map(item => item.species),
            livestock_summary: result.livestock.slice(0, 8).map(item => [item.species, item.animalCount === null ? null : `count ${item.animalCount}`, item.cattleStatus ? `status ${item.cattleStatus}` : null, item.ageGroup ? `age ${item.ageGroup}` : null, item.vaccinatedThisYear === null ? null : `vaccinated this year: ${item.vaccinatedThisYear ? 'yes' : 'no'}`, item.vaccinationDetails ? `vaccination details: ${item.vaccinationDetails}` : null].filter(Boolean).join('; ')).join(' | '),
            change_summary: 'Farmer updated the registered livestock records.',
          },
        })] : []),
      ];
      await Promise.all(memoryWrites);
      setFarms(current=>current.map(item=>item.id===savedFarm.id?savedFarm:item));
    } else {
      throw new Error('This farm setup action is not supported.');
    }
    setActiveFarmId(savedFarm.id);
    setFarmSyncError(null);
    setFarmSetupMode(null);
    setFarmSetupTargetId(null);
    setFarmSaveNotice(farmSetupMode==='recapture' ? 'Farm details updated successfully.' : 'Farm saved successfully.');
    setShowFarmManager(true);
  };
  const handleCaptureFarmLocation=async(farmToEdit:Farm=activeFarm)=>{
    try {
      const { data, error } = await supabase.from('farm_crops')
        .select('crop_name')
        .eq('farm_id',farmToEdit.id)
        .eq('user_id',userId)
        .eq('is_active',true);
      if(error) throw error;
      const selected = [...new Set((data ?? []).map(row=>row.crop_name))];
      setFarmSetupInitialCrops(selected.length ? selected : [farmToEdit.crop]);
      const [{data:livestockRows,error:livestockError},{data:farmAnswers,error:farmAnswersError},{data:cropRows,error:cropRowsError}]=await Promise.all([
        supabase.from('farm_livestock').select('species,animal_count,age_group,cattle_status,vaccinated_this_year,vaccination_details').eq('farm_id',farmToEdit.id).eq('user_id',userId).eq('is_active',true),
        supabase.from('farms').select('years_farmed_land,previous_season_crops,season_before_previous_crops,water_pools_after_rain,water_access,farm_size_value,farm_size_unit,biggest_challenge').eq('id',farmToEdit.id).eq('user_id',userId).single(),
        supabase.from('farm_crops').select('crop_name,variety,planting_date,area_share_percent,input_source,fertiliser_manure_applied,growth_stage').eq('farm_id',farmToEdit.id).eq('user_id',userId).eq('is_active',true),
      ]);
      if(livestockError||farmAnswersError||cropRowsError) throw livestockError||farmAnswersError||cropRowsError;
      setFarmSetupInitialLivestock((livestockRows ?? []).map(row=>({
        species:row.species,animalCount:row.animal_count===null?null:Number(row.animal_count),
        ageGroup:row.age_group,cattleStatus:row.cattle_status,
        vaccinatedThisYear:row.vaccinated_this_year,vaccinationDetails:row.vaccination_details,
      })));
      setFarmSetupInitialQuestionnaire({
        yearsFarmedLand:farmAnswers?.years_farmed_land||'unknown',
        previousSeasonCrops:farmAnswers?.previous_season_crops||[],
        seasonBeforePreviousCrops:farmAnswers?.season_before_previous_crops||[],
        waterPoolsAfterRain:farmAnswers?.water_pools_after_rain,
        waterAccess:farmAnswers?.water_access||'unknown',
        biggestChallenge:farmAnswers?.biggest_challenge||null,
      });
      setFarmSetupInitialCropDetails((cropRows??[]).map(row=>({
        cropName:row.crop_name,variety:row.variety,plantingDate:row.planting_date,
        areaSharePercent:row.area_share_percent===null?null:Number(row.area_share_percent),
        inputSource:row.input_source,fertiliserManureApplied:row.fertiliser_manure_applied,growthStage:row.growth_stage,
      })));
      setFarmSetupInitialFarmSizeAcres(farmAnswers?.farm_size_value === null || farmAnswers?.farm_size_unit !== 'acres' ? null : Number(farmAnswers.farm_size_value));
      setFarmSetupInitialBiggestChallenge(farmAnswers?.biggest_challenge || null);
      setActiveFarmId(farmToEdit.id);
      setShowFarmManager(false);
      setFarmSaveNotice('');
      setFarmSetupTargetId(farmToEdit.id);
      setFarmSetupMode('recapture');
      setFarmSyncError(null);
    } catch(error) {
      console.error('Could not load this farm’s registered crops:',error);
      setFarmSyncError('Could not load this farm’s crop list. Please try again before editing it.');
    }
  };
  const handleSelectFarm=(farm:Farm)=>setActiveFarmId(farm.id);
  const handleDeleteActiveFarm=async()=>{
    if(farms.length<=1) return;
    if(!window.confirm(`Remove ${activeFarm.label} from your account? This cannot be undone.`)) return;
    try {
      await deleteFarm(userId,activeFarm.id);
      const remaining=farms.filter(farm=>farm.id!==activeFarm.id);
      setFarms(remaining);
      setActiveFarmId(remaining[0].id);
      setFarmSyncError(null);
    } catch(error) {
      console.error('Could not remove farm:',error);
      setFarmSyncError('Could not remove this farm. Please try again.');
    }
  };
  const handleUpdateActiveFarm=async(district:District,crop:string)=>{
    const changed={...activeFarm,district,crop};
    try {
      const saved=await updateFarm(userId,changed);
      if(activeFarm.crop!==crop) {
        await syncPrimaryFarmCrop(userId,saved.id,activeFarm.crop,crop);
      }
      setFarms(current=>current.map(f=>f.id===saved.id?saved:f));
      setFarmSyncError(null);
    } catch(error) {
      console.error('Could not update farm:',error);
      setFarmSyncError('Your farm changes could not be fully saved. Please try again.');
    }
  };
  if (identityStatus === 'loading') {
    return <div className="min-h-screen flex items-center justify-center bg-[#f1ebdc] px-6"><div className="text-center"><Loader2 className="mx-auto h-7 w-7 animate-spin text-[#285b40]"/><p className="mt-3 text-sm text-[#52645a]">Checking your farmer identity…</p></div></div>;
  }
  if (identityStatus === 'error') {
    return <div className="min-h-screen flex items-center justify-center bg-[#f1ebdc] px-5"><div className="w-full max-w-md rounded-3xl border border-[#e6dcc8] bg-[#faf7ef] p-6 text-center"><Sprout className="mx-auto h-8 w-8 text-[#285b40]"/><h1 className="mt-3 text-xl font-semibold text-[#1d2d27]">Farmer identity check</h1><p className="mt-2 text-sm text-[#66746b]">{identityCheckError}</p><button type="button" onClick={() => void checkFarmerIdentity()} className="mt-5 w-full rounded-xl bg-[#174432] px-4 py-3 text-sm font-semibold text-white">Try again</button></div></div>;
  }
  if (identityStatus === 'review') {
    return <FarmerIdentityReview onComplete={async () => {
      setIdentityStatus('confirmed');
      if (activeFarm) await handleCaptureFarmLocation();
    }}/>;
  }

  if(!activeFarm) {
    if(farmSetupMode==='initial') return <FarmSetup title="Create your first farm" initialLabel="My farm" onSave={handleSaveFarmSetup}/>;
    return <div className="min-h-screen bg-parchment-100 flex items-center justify-center px-6 text-center text-sm text-soil-700">{farmSyncError || 'Loading your farm…'}</div>;
  }

  return (
    <div className={'min-h-screen bg-[#0E2319] flex flex-col font-sans ' + (activeTab === 'kato' ? 'pb-0' : 'pb-24')} id="app-root">
      {activeTab !== 'home' && activeTab !== 'weather' && activeTab !== 'kato' && <BrandHeader onOpenAccount={() => setActiveTab('account')} onOpenUpdates={() => setActiveTab('updates')} />}
      {announcement && activeTab !== 'kato' && <div role="status" className="mx-auto mt-3 w-full max-w-3xl px-4 sm:px-6"><div className="rounded-xl border border-[#ead7a8] bg-[#fff3d5] px-4 py-3 text-sm text-soil-900">{announcement}</div></div>}
      <main className={activeTab === 'kato' ? 'flex-1 w-full min-w-0 max-w-none' : 'flex-1 w-full max-w-3xl mx-auto'}>
        {farmSyncError&&<div className="mx-4 sm:mx-6 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{farmSyncError}</div>}
        {activeTab==='farm' && <FarmOverview farm={activeFarm} onManage={()=>{setFarmSaveNotice('');setShowFarmManager(true);}}/>}
        {activeTab==='intelligence' && <IntelligenceHub onWeather={()=>setActiveTab('weather')} onDisease={()=>setActiveTab('disease')} onSoil={()=>hasSavedFarmLocation?setShowSoilCalculator(true):setComingSoon({title:'Set farm location first',description:'Select the farm’s district and sub-county before using Soil Intelligence.'})} onKnowledge={()=>setShowKnowledgeCentre(true)}/>}
        {activeTab==='updates' && <section className="mx-auto max-w-3xl px-4 py-7 text-[#edf4ed] sm:px-6"><p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#9acb82]">FARM SIGNALS</p><h1 className="mt-2 text-3xl font-semibold tracking-[-0.04em]">Updates</h1><p className="mt-2 text-sm text-[#9aafa2]">Relevant risks, opportunities, market information and Kato follow-ups.</p><div className="mt-5 rounded-[22px] border border-white/10 bg-[#10251b] p-4"><NotificationCenter userId={userId}/><p className="mt-2 text-xs text-[#9aafa2]">Open your updates inbox to review information matched to your registered farms.</p></div></section>}
        {activeTab==='home' && <HomeDashboard farm={activeFarm} farmerName={farmerName} weather={weatherData} weatherLocationLabel={weatherLocationLabel} loading={loadingWeather} onOpenWeather={()=>setActiveTab('weather')} onOpenDistrict={()=>{setFarmSaveNotice('');setShowFarmManager(true);}} onOpenKato={()=>setActiveTab('kato')} onOpenUpdates={()=>setActiveTab('updates')} onOpenAccount={()=>setActiveTab('account')}/>}
        {activeTab==='weather' && <React.Suspense fallback={<ScreenLoader label="Loading weather…"/>}><div className="mx-auto w-full max-w-[430px]">
          {loadingWeather&&<div className="fixed inset-0 z-20 flex items-center justify-center bg-[#0E2319]/70 px-5"><div className="rounded-2xl bg-[#153124] p-5 text-center text-white"><Loader2 className="mx-auto h-7 w-7 animate-spin text-[#4ADE80]"/><p className="mt-2 text-xs text-[#A3B899]">Loading your farm forecast…</p></div></div>}
          {weatherError&&!loadingWeather&&<div className="m-4 rounded-2xl bg-[#2E211D] p-5 text-white"><AlertCircle className="h-6 w-6 text-[#F29B8E]"/><p className="mt-2 text-sm font-bold">Weather unavailable</p><p className="mt-1 text-xs text-[#E5C9C3]">{weatherError}</p><button onClick={()=>void fetchWeather(activeFarm)} className="mt-3 rounded-full bg-[#34A853] px-4 py-2 text-xs font-bold text-white"><RefreshCw className="mr-1 inline h-3 w-3"/>Try again</button></div>}
          {!loadingWeather&&!weatherError&&weatherData&&<WeatherDashboard weatherData={weatherData} district={activeFarm.district} locationLabel={weatherLocationLabel} cropName={selectedActivePlot?.cropName ?? activeFarm.crop} farms={farms} activeFarm={activeFarm} onSelectFarm={handleSelectFarm} onAddFarm={handleAddFarm} onOpenDistrictPicker={()=>void handleCaptureFarmLocation()} onDeleteFarm={handleDeleteActiveFarm} onAskKato={(question)=>{setPendingKatoQuestion(question || 'Help me understand the weather forecast for my farm.');setActiveTab('kato');}} onOpenIntelligence={()=>setActiveTab('intelligence')} onBack={()=>setActiveTab('home')}/>}
        </div></React.Suspense>}{activeTab==='disease' && <div className="px-4 sm:px-6 py-5"><React.Suspense fallback={<ScreenLoader label="Loading crop health…"/>}><DiseaseDetection farmId={activeFarm.id} plotId={selectedActivePlot?.id} onCreateCarePlan={async ({farmId,plotId,cropName,diagnosis})=>{const scanFarm=farms.find(farm=>farm.id===farmId);if(!scanFarm)throw new Error('The farm used for this scan is no longer available.');const scanWeather=activeFarm.id===farmId?weatherData:null;const scanWeatherDistrictName=activeFarm.id===farmId&&weatherFarmId===scanFarm.id?scanFarm.district.name:null;const now=new Date();const {data:plan,error:planError}=await supabase.from('crop_care_plans').insert({user_id:userId,farm_id:farmId,plot_id:plotId??null,crop_name:cropName,district_name:scanFarm.district.name,issue_name:diagnosis.simpleDiseaseName||diagnosis.diseaseName||'Possible crop issue',diagnosis_status:'unconfirmed',status:'active',care_plan:{summary:`Monitor ${cropName}: ${diagnosis.simpleDiseaseName||diagnosis.diseaseName||'possible crop issue'}`,source:'disease_scan',provider_match_score:diagnosis.confidence,observations:diagnosis.whatObserved},source_scan:{outcome:diagnosis.outcome,disease_name:diagnosis.diseaseName||null,simple_disease_name:diagnosis.simpleDiseaseName||null,match_score:diagnosis.confidence,observations:diagnosis.whatObserved,scanned_at:now.toISOString(),weather_district:scanWeatherDistrictName,weather_snapshot:scanWeatherDistrictName?scanWeather:null}}).select('id').single();if(planError||!plan)throw planError||new Error('Could not create crop-care plan');const specs=[{days:0,title:'Check the symptoms on the affected plant',instructions:'Compare the visible signs with the scan notes. Do not apply a treatment until the problem is better verified.',task_type:'inspect'},{days:2,title:'Inspect nearby plants',instructions:'Look for similar signs on nearby plants and record what you find.',task_type:'inspect'},{days:5,title:'Review the crop condition',instructions:'Check whether the affected area is spreading, staying the same or improving. Record your observations.',task_type:'inspect'},{days:7,title:'Follow up with a new crop photo',instructions:'Take a clear photo from a similar angle so the crop can be reviewed again.',task_type:'photo_check'}];const {error:taskError}=await supabase.from('crop_care_tasks').insert(specs.map(t=>({plan_id:plan.id,user_id:userId,title:t.title,instructions:t.instructions,task_type:t.task_type,due_at:new Date(now.getTime()+t.days*86400000+3600000).toISOString(),status:'pending'})));if(taskError){
          console.error('Care plan saved, but follow-up calendar tasks could not be saved:',{code:taskError.code,message:taskError.message,details:taskError.details});
          const safeFallback=specs.map(t=>({plan_id:plan.id,user_id:userId,title:t.title,instructions:t.instructions,task_type:t.task_type==='photo_check'?'photo_check':'inspect',due_at:new Date(now.getTime()+t.days*86400000+3600000).toISOString(),status:'pending'}));
          const {error:retryError}=await supabase.from('crop_care_tasks').insert(safeFallback);
          if(retryError)console.error('Care calendar retry failed:',{code:retryError.code,message:retryError.message,details:retryError.details});
        }const katoGuidance=await generateKatoCareGuidance({farmId,cropName,districtName:scanFarm.district.name,issueName:diagnosis.simpleDiseaseName||diagnosis.diseaseName||'Possible crop issue',confidence:diagnosis.confidence,observations:diagnosis.whatObserved||'No scan observations available',weatherContext:scanWeatherDistrictName?scanWeather:null,weatherDistrictName:scanWeatherDistrictName});if(katoGuidance){const {error:guidanceError}=await supabase.from('crop_care_plans').update({care_plan:{summary:`Monitor ${cropName}: ${diagnosis.simpleDiseaseName||diagnosis.diseaseName||'possible crop issue'}`,source:'disease_scan',provider_match_score:diagnosis.confidence,observations:diagnosis.whatObserved,kato_guidance:katoGuidance,kato_generated_at:new Date().toISOString()}}).eq('id',plan.id).eq('user_id',userId);if(guidanceError)console.warn('Could not save Kato guidance to crop-care plan:',guidanceError);}return plan.id;}} userId={userId} districtName={activeFarm.district.name} weatherData={weatherFarmId===activeFarm.id?weatherData:null} weatherDistrictName={weatherFarmId===activeFarm.id?activeFarm.district.name:null}/> </React.Suspense></div>}
        {activeTab==='kato' && <React.Suspense fallback={<ScreenLoader label="Opening Kato…"/>}><KatoChat userId={userId} farmId={activeFarm.id} plotId={selectedActivePlot?.id ?? null} district={activeFarm.district} cropName={selectedActivePlot?.cropName ?? activeFarm.crop} weatherData={weatherFarmId===activeFarm.id?weatherData:null} weatherDistrictName={weatherFarmId===activeFarm.id?activeFarm.district.name:null} initialQuestion={pendingKatoQuestion} onInitialQuestionHandled={()=>setPendingKatoQuestion(null)} farmerName={farmerName} farms={farms} activeFarm={activeFarm} onSelectFarm={handleSelectFarm} onBack={()=>setActiveTab('home')}/></React.Suspense>}
        {activeTab==='account'&&<div className="px-4 sm:px-6 py-5"><React.Suspense fallback={<ScreenLoader label="Loading account…"/>}><AccountScreen/></React.Suspense><div className="mt-5 grid grid-cols-2 gap-2">
          <button onClick={()=>hasSavedFarmLocation?setShowSoilCalculator(true):setComingSoon({title:'Set farm location first',description:'Select the farm’s district and sub-county before using Soil Intelligence.'})} className="rounded-xl border border-[#e6dcc8] bg-[#f8f4eb] p-3 text-left"><Wrench className="h-4 w-4 text-leaf-700 mb-2"/><span className="text-xs font-bold text-soil-900">Farm tools</span></button>
          <button onClick={()=>setComingSoon({title:'Livestock advisor',description:'Livestock care guidance is being prepared for a future Omulimi update.'})} className="rounded-xl border border-[#e6dcc8] bg-[#f8f4eb] p-3 text-left"><Sprout className="h-4 w-4 text-leaf-700 mb-2"/><span className="text-xs font-bold text-soil-900">Livestock advisor</span></button>
        </div></div>}
      </main>
      {showKnowledgeCentre&&<React.Suspense fallback={<ScreenLoader label="Opening farming knowledge…"/>}><KnowledgeCentre onBack={()=>setShowKnowledgeCentre(false)} onAskKato={(question)=>{setPendingKatoQuestion(question);setShowKnowledgeCentre(false);setActiveTab('kato');}}/></React.Suspense>}
      {showFarmManager&&<FarmManager farms={farms} activeFarmId={activeFarm.id} savedNotice={farmSaveNotice} onAdd={handleAddFarm} onEdit={(farm)=>void handleCaptureFarmLocation(farm)} onSelectFarm={handleSelectFarm} onClose={()=>setShowFarmManager(false)}/>}
      {farmSetupMode==='add'&&<FarmSetup title="Add another farm" initialLabel={`Farm ${farms.length + 1}`} onCancel={()=>setFarmSetupMode(null)} onSave={handleSaveFarmSetup}/>}
      {farmSetupMode==='recapture'&&<FarmSetup title="Edit farm details" initialLabel={activeFarm.label} initialFarmerRole={activeFarm.farmerRole ?? 'unknown'} initialCrops={farmSetupInitialCrops} initialLivestock={farmSetupInitialLivestock} initialFarmQuestionnaire={farmSetupInitialQuestionnaire} initialCropDetails={farmSetupInitialCropDetails} initialFarmSizeAcres={farmSetupInitialFarmSizeAcres} initialBiggestChallenge={farmSetupInitialBiggestChallenge} initialLocation={{
        latitude:activeFarm.latitude ?? activeFarm.district.latitude,
        longitude:activeFarm.longitude ?? activeFarm.district.longitude,
        accuracyM:activeFarm.locationAccuracyM ?? null,
        capturedAt:activeFarm.locationCapturedAt ?? null,
        locationSource:activeFarm.locationSource ?? 'legacy_district',
        locationLabel:activeFarm.locationLabel ?? null,
        village:activeFarm.village ?? null,
        parish:activeFarm.parish ?? null,
        subcounty:activeFarm.subcounty ?? null,
        districtUnitId:activeFarm.districtUnitId ?? null,
        subcountyUnitId:activeFarm.subcountyUnitId ?? null,
        parishUnitId:activeFarm.parishUnitId ?? null,
        villageUnitId:activeFarm.villageUnitId ?? null,
        district:activeFarm.district,
      }} onCancel={()=>{setFarmSetupMode(null);setFarmSetupTargetId(null);}} onSave={handleSaveFarmSetup}/>} 
      {comingSoon&&<div className="fixed inset-0 z-40 bg-soil-900/50 flex items-center justify-center p-4"><div className="w-full max-w-sm rounded-3xl bg-[#f8f4eb] border border-[#e6dcc8] p-6 text-center shadow-xl"><div className="h-14 w-14 rounded-2xl bg-leaf-100 flex items-center justify-center mx-auto"><Wrench className="h-7 w-7 text-leaf-700"/></div><p className="text-xs font-bold text-leaf-700 mt-4">COMING SOON</p><h2 className="text-xl font-bold text-soil-900 mt-1">{comingSoon.title}</h2><p className="text-sm text-soil-600 mt-2">{comingSoon.description}</p><button onClick={()=>setComingSoon(null)} className="mt-5 w-full rounded-xl bg-leaf-700 text-white py-3 text-sm font-bold">Got it</button></div></div>}
      {!showSoilCalculator&&!showKnowledgeCentre&&activeTab !== 'kato'&&<BottomNav active={activeTab} onChange={setActiveTab}/>} 
      {showSoilCalculator&&<React.Suspense fallback={<ScreenLoader label="Loading Soil Intelligence…"/>}><div className="fixed inset-0 z-40 overflow-y-auto bg-[#f1ebdc]"><div className="mx-auto min-h-full w-full max-w-3xl"><SoilCalculator userId={userId} farmId={activeFarm.id} plotId={selectedActivePlot?.id ?? null} initialCrop={selectedActivePlot?.cropName ?? activeFarm.crop} initialLatitude={selectedActivePlot?.centroid_latitude ?? activeFarm.latitude ?? 0} initialLongitude={selectedActivePlot?.centroid_longitude ?? activeFarm.longitude ?? 0} initialLocation={[activeFarm.village,activeFarm.subcounty,activeFarm.district.name].filter(Boolean).join(', ') + ', Uganda'} onBack={()=>setShowSoilCalculator(false)}/></div></div></React.Suspense>}

    </div>
  );
}

export default function App() {
  const [session,setSession]=useState<Session|null>(null);
  const [checkingSession,setCheckingSession]=useState(true);
  useEffect(()=>{
    let mounted=true;
    supabase.auth.getSession().then(({data,error})=>{if(!mounted)return;if(error)console.error('Could not load session:',error);setSession(data.session);setCheckingSession(false);});
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,newSession)=>{if(!mounted)return;setSession(newSession);setCheckingSession(false);});
    return ()=>{mounted=false;subscription.unsubscribe();};
  },[]);
  const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const isCommandCentre = currentPath === '/command-centre';

  if (checkingSession) {
    return <div className="min-h-screen flex items-center justify-center bg-parchment-100 text-soil-700">
      {isCommandCentre ? 'Opening Omulimi Command Centre…' : 'Checking your Omulimi account…'}
    </div>;
  }
  if (isCommandCentre) return <React.Suspense fallback={<ScreenLoader label="Opening Command Centre…"/>}><CommandCentre session={session}/></React.Suspense>;
  if (!session) return <AuthScreen/>;
  return <AuthenticatedApp userId={session.user.id}/>;
}
