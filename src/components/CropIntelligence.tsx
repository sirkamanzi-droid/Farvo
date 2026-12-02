import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, ChevronDown, CloudRain, Leaf, Loader2, Sprout, Sun, AlertTriangle, Wind, CircleHelp, SkipForward } from 'lucide-react';
import { buildCropWeatherRisks } from '../utils/cropWeatherIntelligence';
import { supabase } from '../lib/supabase';
import type { WeatherData } from '../types';

type Stage = { id: string; label: string; cue: string; actions: string[] };
type CropPlan = { crop: string; stages: Stage[] };

const PLANS: CropPlan[] = [
  { crop: 'maize', stages: [
    { id: 'establishment', label: 'Establishment', cue: 'Seedlings have emerged and the first leaves are opening.', actions: ['Walk the rows and check for missing or weak seedlings.', 'Remove early weeds before they compete strongly with young maize.', 'Check for waterlogging after rain and keep drainage channels clear.'] },
    { id: 'vegetative', label: 'Vegetative growth', cue: 'The plants are growing taller and producing new leaves.', actions: ['Scout leaves and stems for fall armyworm signs and other unusual damage.', 'Keep the crop weed-free, especially before the canopy closes.', 'Check plant growth across the field and note uneven or weak patches.'] },
    { id: 'flowering', label: 'Tasselling and silking', cue: 'Tassels are visible at the top and silks emerge from the ears.', actions: ['Check that silks and tassels are developing across the field.', 'Avoid unnecessary disturbance around flowering plants.', 'Watch for water stress and record any pest or disease symptoms.'] },
    { id: 'grain_filling', label: 'Grain filling', cue: 'Ears are formed and kernels are developing.', actions: ['Check ears for poor filling, insect damage and signs of mould.', 'Keep the field accessible for monitoring and plan harvest arrangements.', 'Avoid leaving mature ears exposed longer than necessary.'] },
    { id: 'maturity', label: 'Maturity and harvest', cue: 'Leaves and husks are drying and kernels are hardening.', actions: ['Check grain maturity before harvesting.', 'Dry harvested grain properly on a clean surface.', 'Store only dry, clean grain in a dry, well-ventilated store and inspect it regularly.'] },
  ]},
  { crop: 'beans', stages: [
    { id: 'establishment', label: 'Emergence', cue: 'Bean seedlings have emerged and the first leaves are opening.', actions: ['Check plant population and gaps along the rows.', 'Remove weeds while seedlings are still small.', 'Inspect leaves for chewing damage and unusual spots.'] },
    { id: 'vegetative', label: 'Vegetative growth', cue: 'Plants are producing leaves and branches.', actions: ['Keep weeds under control without damaging bean roots.', 'Inspect both sides of leaves for pests and disease symptoms.', 'Avoid working in the crop when foliage is wet to reduce disease spread.'] },
    { id: 'flowering', label: 'Flowering', cue: 'Flowers are visible on the plants.', actions: ['Monitor flower development and look for flower drop.', 'Check soil moisture and drainage; avoid waterlogging.', 'Scout for insects and leaf diseases and record affected areas.'] },
    { id: 'pod_filling', label: 'Pod formation and filling', cue: 'Pods are visible and seeds are developing inside them.', actions: ['Check pods for feeding damage and disease symptoms.', 'Keep the field free of competing weeds.', 'Plan harvest and drying space before pods mature.'] },
    { id: 'maturity', label: 'Maturity and harvest', cue: 'Most pods are mature and changing colour or drying.', actions: ['Harvest at suitable maturity to reduce field losses.', 'Dry pods thoroughly before threshing.', 'Store clean, dry grain in a dry place and check for storage pests.'] },
  ]},
  { crop: 'coffee', stages: [
    { id: 'establishment', label: 'Establishment', cue: 'Young coffee plants are settling into the field after planting.', actions: ['Check young plants for survival, wilting and physical damage.', 'Maintain suitable shade and mulch while keeping mulch away from direct stem contact.', 'Keep weeds down around young plants without injuring roots.'] },
    { id: 'vegetative', label: 'Vegetative growth', cue: 'The coffee plant is producing new branches and leaves.', actions: ['Prune only unwanted suckers and damaged or diseased branches using clean tools.', 'Inspect stems and branches for pest damage, including borer holes.', 'Maintain ground cover and manage competing weeds.'] },
    { id: 'flowering', label: 'Flowering', cue: 'White coffee flowers are visible after suitable rainfall.', actions: ['Record flowering and observe whether flowering is even across the garden.', 'Maintain soil cover and monitor moisture during dry spells.', 'Avoid unnecessary disturbance of flowering branches.'] },
    { id: 'fruit_development', label: 'Berry development', cue: 'Small green berries are developing and enlarging.', actions: ['Inspect berries and branches for pest or disease symptoms.', 'Maintain clean garden sanitation and remove clearly diseased material appropriately.', 'Monitor soil moisture and protect the root zone with suitable ground cover.'] },
    { id: 'ripening', label: 'Ripening and harvest', cue: 'Berries are changing from green towards red or yellow, depending on variety.', actions: ['Pick ripe berries regularly rather than mixing them with unripe berries.', 'Keep harvested cherries clean and process them promptly.', 'Record harvest volumes and note any pest or quality problems.'] },
    { id: 'post_harvest', label: 'Post-harvest care', cue: 'The main picking round has finished.', actions: ['Prune and shape plants according to the local coffee extension guidance.', 'Remove fallen or diseased berries and maintain garden sanitation.', 'Review yield, costs and field observations before the next flowering cycle.'] },
  ]},
  { crop: 'banana', stages: [
    { id: 'establishment', label: 'Establishment', cue: 'A newly planted sucker or plantlet is establishing roots and leaves.', actions: ['Check that the plant is upright and establishing well.', 'Keep the area around the mat free of competing weeds.', 'Maintain mulch and ensure excess water can drain away.'] },
    { id: 'vegetative', label: 'Leaf and stem growth', cue: 'The plant is producing leaves and building its pseudostem.', actions: ['Retain a manageable set of healthy followers and remove unwanted suckers.', 'Remove dead leaves carefully and keep the mat area clean.', 'Check for weevils, nematode damage and unusual leaf symptoms.'] },
    { id: 'flowering', label: 'Flowering', cue: 'The banana inflorescence or flower bud has emerged.', actions: ['Check the bunch and plant for physical damage or pest symptoms.', 'Keep the mat stable and manage excess suckers.', 'Observe soil moisture and drainage around the mat.'] },
    { id: 'bunch_development', label: 'Bunch development', cue: 'Fingers are forming and the bunch is enlarging.', actions: ['Support heavy bunches where needed to prevent the plant from falling.', 'Remove the male bud when appropriate for the variety and local practice.', 'Keep the mat clean and monitor fruit for pests or damage.'] },
    { id: 'harvest', label: 'Harvest', cue: 'The fingers are full and the bunch is approaching harvest maturity.', actions: ['Harvest carefully to avoid bruising and damage.', 'Keep bunches clean during handling and transport.', 'Record bunch weight or count and retain healthy planting material.'] },
  ]},
  { crop: 'tomato', stages: [
    { id: 'establishment', label: 'Transplant establishment', cue: 'Recently transplanted seedlings are recovering and producing new growth.', actions: ['Check that transplants are established and not wilting.', 'Water at the root zone when needed and avoid prolonged leaf wetness.', 'Inspect young plants for cutworms, leaf damage and early disease signs.'] },
    { id: 'vegetative', label: 'Vegetative growth', cue: 'Plants are producing stems and leaves before heavy flowering.', actions: ['Stake or support plants where the production system requires it.', 'Remove weeds and inspect lower leaves for disease symptoms.', 'Use clean tools and avoid handling plants when foliage is wet.'] },
    { id: 'flowering', label: 'Flowering and fruit set', cue: 'Yellow flowers are open and small fruits begin to form.', actions: ['Check flowers and young fruits for drop or damage.', 'Maintain even soil moisture and avoid waterlogging.', 'Scout regularly for tomato pests and leaf or fruit disease symptoms.'] },
    { id: 'fruiting', label: 'Fruit development', cue: 'Green fruits are enlarging on the plant.', actions: ['Inspect fruits for holes, rot and other damage.', 'Keep foliage supported and improve airflow around plants.', 'Water consistently at the root zone and avoid wetting foliage where possible.'] },
    { id: 'harvest', label: 'Ripening and harvest', cue: 'Fruits are reaching the colour and size required for harvest.', actions: ['Harvest at the maturity stage required by your market.', 'Handle fruits gently and separate damaged produce.', 'Remove badly diseased plant material and record harvest quantity.'] },
  ]},
  { crop: 'irish potato', stages: [
    { id: 'establishment', label: 'Emergence', cue: 'Potato shoots have emerged through the soil.', actions: ['Check emergence and identify gaps or weak patches.', 'Inspect young leaves for unusual spots or pest damage.', 'Check drainage and avoid leaving water standing in the field.'] },
    { id: 'vegetative', label: 'Vegetative growth', cue: 'Plants are producing a leafy canopy.', actions: ['Keep weeds under control before the canopy closes.', 'Earth up where appropriate to protect developing tubers.', 'Scout leaves regularly for late blight-like symptoms and seek confirmation quickly.'] },
    { id: 'tuber_initiation', label: 'Tuber initiation', cue: 'Small tubers are beginning to form below the soil.', actions: ['Maintain even soil moisture and avoid waterlogging.', 'Avoid disturbing the root zone unnecessarily.', 'Inspect foliage frequently for disease symptoms.'] },
    { id: 'bulking', label: 'Tuber bulking', cue: 'Tubers are enlarging below ground.', actions: ['Maintain soil cover around tubers and prevent greening.', 'Monitor foliage and remove volunteer or diseased plants appropriately.', 'Check drainage after heavy rain and avoid compacting wet soil.'] },
    { id: 'maturity', label: 'Maturity and harvest', cue: 'The crop is nearing maturity and foliage is beginning to decline.', actions: ['Confirm maturity before harvesting and allow skins to set where appropriate.', 'Avoid harvesting in very wet soil where possible.', 'Sort damaged tubers and store healthy produce in a cool, dark, ventilated place.'] },
  ]},
];

function normaliseCrop(value: string) {
  const crop = value.toLowerCase();
  if (crop.includes('banana') || crop.includes('matooke')) return 'banana';
  if (crop.includes('potato')) return 'irish potato';
  if (crop.includes('tomato')) return 'tomato';
  if (crop.includes('coffee')) return 'coffee';
  if (crop.includes('bean')) return 'beans';
  if (crop.includes('maize')) return 'maize';
  return crop;
}

function CropCard({ row, rowKey, userId, farmId, weather }: { key?: React.Key; row: any; rowKey: string; userId: string; farmId: string; weather: WeatherData | null }) {
  const plan = PLANS.find(item => item.crop === normaliseCrop(row.crop_name));
  const [stage, setStage] = useState<string>(row.growth_stage || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [taskEvents, setTaskEvents] = useState<any[]>([]);
  const [taskSaving, setTaskSaving] = useState('');
  const [taskError, setTaskError] = useState('');
  useEffect(() => { setStage(row.growth_stage || ''); }, [rowKey, row.growth_stage]);
  useEffect(() => {
    let cancelled = false;
    const loadTaskEvents = async () => {
      const { data, error } = await supabase.from('farm_events')
        .select('id,payload,occurred_at')
        .eq('user_id', userId).eq('farm_id', farmId).eq('event_type', 'follow_up')
        .order('occurred_at', { ascending: false }).limit(200);
      if (cancelled) return;
      if (error) {
        console.error('Could not load crop-care activity history:', error);
        setTaskError('Activity history is temporarily unavailable.');
        return;
      }
      setTaskEvents((data || []).filter((event: any) => event.payload?.kind === 'crop_care_task' && event.payload?.crop_id === row.id));
    };
    void loadTaskEvents();
    return () => { cancelled = true; };
  }, [row.id, userId, farmId]);
  const recordTaskStatus = async (index: number, status: 'completed' | 'skipped' | 'needs_help') => {
    if (!activeStage) return;
    const taskKey = `${row.id}:${stage}:${index}`;
    setTaskSaving(taskKey);
    setTaskError('');
    const occurredAt = new Date().toISOString();
    const payload = { kind: 'crop_care_task', task_key: taskKey, crop_id: row.id, crop_name: row.crop_name, stage_id: stage, activity: activeStage.actions[index], status };
    const { data, error } = await supabase.from('farm_events').insert({
      user_id: userId, farm_id: farmId, event_type: 'follow_up', source: 'farmer',
      occurred_at: occurredAt, payload,
      idempotency_key: `crop-care-${row.id}-${stage}-${index}-${status}-${Date.now()}`,
    }).select('id,payload,occurred_at').single();
    setTaskSaving('');
    if (error) {
      console.error('Could not save crop-care activity:', error);
      setTaskError('Could not save that update. Please try again.');
      return;
    }
    setTaskEvents(previous => [data, ...previous]);
  };
  const activeStage = plan?.stages.find(item => item.id === stage);
  const weatherRisks = buildCropWeatherRisks(normaliseCrop(row.crop_name), stage, weather);
  const updateStage = async (value: string) => {
    setStage(value);
    setSaving(true);
    setSaved(false);
    const { error } = await supabase.from('farm_crops').update({ growth_stage: value || null })
      .eq('id', row.id).eq('farm_id', farmId).eq('user_id', userId);
    setSaving(false);
    if (error) {
      setStage(row.growth_stage || '');
      console.error('Could not save crop growth stage:', error);
      return;
    }
    setSaved(true);
    window.setTimeout(() => setSaved(false), 2200);
  };
  if (!plan) return (
    <div className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
      <p className="font-semibold text-[#1d2d27]">{row.crop_name}</p>
      <p className="mt-1 text-xs text-[#66746b]">Crop-stage guidance is being prepared for this crop.</p>
    </div>
  );
  return (
    <article className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#1d2d27]">{row.crop_name}</p>
          <p className="mt-0.5 text-[11px] text-[#78857b]">{row.variety ? row.variety + ' · ' : ''}{row.planting_date ? 'Planted ' + new Date(row.planting_date + 'T00:00:00').toLocaleDateString() : 'Planting date not recorded'}</p>
        </div>
        <Sprout className="h-5 w-5 shrink-0 text-[#285b40]" />
      </div>
      <label className="mt-4 block text-[11px] font-semibold uppercase tracking-wide text-[#78857b]">What stage is your crop at?</label>
      <div className="relative mt-1.5">
        <select value={stage} onChange={event => void updateStage(event.target.value)} disabled={saving} className="w-full appearance-none rounded-xl border border-[#ded8c9] bg-white px-3 py-3 pr-9 text-sm text-[#1d2d27] outline-none focus:border-[#285b40]">
          <option value="">Choose the stage you can see</option>
          {plan.stages.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-3.5 h-4 w-4 text-[#78857b]" />
      </div>
      {saving && <p className="mt-2 flex items-center gap-1.5 text-xs text-[#66746b]"><Loader2 className="h-3 w-3 animate-spin" />Saving stage…</p>}
      {saved && <p className="mt-2 flex items-center gap-1.5 text-xs text-[#285b40]"><CheckCircle2 className="h-3 w-3" />Stage saved</p>}
      {activeStage ? <>
        <p className="mt-3 rounded-xl bg-[#e9eee3] px-3 py-2.5 text-xs leading-relaxed text-[#42584a]">{activeStage.cue}</p>
        <div className="mt-3 flex items-center gap-2 text-xs font-semibold text-[#285b40]"><CalendarDays className="h-4 w-4" /> Priorities for this stage</div>
        <ul className="mt-2 space-y-3">
          {activeStage.actions.map((action, index) => {
            const taskKey = `${row.id}:${stage}:${index}`;
            const latest = taskEvents.find(event => event.payload?.task_key === taskKey);
            const status = latest?.payload?.status as string | undefined;
            return <li key={taskKey} className="rounded-xl border border-[#e6dcc8] bg-white/70 p-3">
              <p className="text-xs leading-relaxed text-[#52645a]">{action}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {status === 'completed' ? <span className="inline-flex items-center gap-1 rounded-full bg-[#e4eee3] px-2 py-1 text-[10px] font-semibold text-[#285b40]"><CheckCircle2 className="h-3 w-3" />Completed</span>
                  : status === 'skipped' ? <span className="rounded-full bg-[#f1eee7] px-2 py-1 text-[10px] font-semibold text-[#716b5e]">Skipped</span>
                  : status === 'needs_help' ? <span className="inline-flex items-center gap-1 rounded-full bg-[#f5ebd2] px-2 py-1 text-[10px] font-semibold text-[#8b6531]"><CircleHelp className="h-3 w-3" />Needs help</span>
                  : <span className="rounded-full bg-[#f1eee7] px-2 py-1 text-[10px] text-[#716b5e]">Not updated</span>}
                <button type="button" disabled={!!taskSaving} onClick={() => void recordTaskStatus(index, 'completed')} className="rounded-lg border border-[#cbd9c9] px-2.5 py-1.5 text-[10px] font-semibold text-[#285b40] disabled:opacity-50">Done</button>
                <button type="button" disabled={!!taskSaving} onClick={() => void recordTaskStatus(index, 'needs_help')} className="rounded-lg border border-[#e2d3b5] px-2.5 py-1.5 text-[10px] font-semibold text-[#8b6531] disabled:opacity-50">Need help</button>
                <button type="button" disabled={!!taskSaving} onClick={() => void recordTaskStatus(index, 'skipped')} className="rounded-lg border border-[#ded8c9] px-2.5 py-1.5 text-[10px] text-[#66746b] disabled:opacity-50"><SkipForward className="inline h-3 w-3" /> Skip</button>
                {taskSaving === taskKey && <Loader2 className="h-3 w-3 animate-spin text-[#285b40]" />}
              </div>
            </li>;
          })}
        </ul>
        {taskError && <p className="mt-2 text-[11px] text-[#9a553b]">{taskError}</p>}
        <p className="mt-2 text-[10px] text-[#899188]">Your updates are saved to this farm’s activity history and can inform future Kato guidance.</p>
      </> : <p className="mt-3 text-xs leading-relaxed text-[#66746b]">Select the stage that best matches what you see. Omulimi will not guess a stage from the planting date alone.</p>}
      {weatherRisks.map(risk => <div key={risk.id} className="mt-3 flex gap-2 rounded-xl bg-[#f5ebd2] p-3">
        {risk.id === 'wet_conditions' ? <CloudRain className="mt-0.5 h-4 w-4 shrink-0 text-[#8b6531]" /> : risk.id === 'strong_wind' ? <Wind className="mt-0.5 h-4 w-4 shrink-0 text-[#8b6531]" /> : <Sun className="mt-0.5 h-4 w-4 shrink-0 text-[#8b6531]" />}
        <div><p className="text-xs font-semibold text-[#5e4d30]">{risk.title}</p><p className="mt-1 text-[11px] leading-relaxed text-[#6f624d]">{risk.detail}</p></div>
      </div>)}
    </article>
  );
}

export default function CropIntelligence({ userId, farmId, weather }: { userId: string; farmId: string; weather: WeatherData | null }) {
  const [crops, setCrops] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      const { data, error: queryError } = await supabase.from('farm_crops')
        .select('id,crop_name,variety,planting_date,growth_stage')
        .eq('farm_id', farmId).eq('user_id', userId).eq('is_active', true)
        .order('created_at', { ascending: true });
      if (cancelled) return;
      if (queryError) {
        console.error('Could not load registered crops for Crop Intelligence:', queryError);
        setError('Your crop records could not be loaded right now.');
        setCrops([]);
      } else {
        setCrops(data ?? []);
      }
      setLoading(false);
    };
    void load();
    return () => { cancelled = true; };
  }, [farmId, userId]);
  const supportedCount = useMemo(() => crops.filter(row => PLANS.some(plan => plan.crop === normaliseCrop(row.crop_name))).length, [crops]);
  return (
    <section className="mb-7">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div><div className="flex items-center gap-2"><Leaf className="h-4 w-4 text-[#285b40]" /><h2 className="text-xl font-semibold text-[#1d2d27]">Crop priorities</h2></div><p className="mt-1 text-xs text-[#78857b]">Guidance matched to what is growing on your farm</p></div>
        {crops.length > 0 && <span className="text-[11px] text-[#78857b]">{supportedCount} of {crops.length} supported</span>}
      </div>
      {loading ? <div className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-5 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-[#285b40]" /><p className="mt-2 text-xs text-[#66746b]">Loading your crops…</p></div>
        : error ? <div className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4 text-xs text-[#66746b]">{error}</div>
        : crops.length === 0 ? <div className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4"><p className="text-sm font-semibold text-[#1d2d27]">No crop records yet</p><p className="mt-1 text-xs leading-relaxed text-[#66746b]">Add your crops and planting details in Manage Farm to receive stage-specific priorities.</p></div>
        : <div className="space-y-3">{crops.map(row => <CropCard key={row.id} rowKey={String(row.id)} row={row} userId={userId} farmId={farmId} weather={weather} />)}</div>}
      <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-relaxed text-[#899188]"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />General field guidance, not a substitute for checking the crop or consulting your local extension worker. Weather signals use the district forecast, not a sensor in your field.</p>
    </section>
  );
}
