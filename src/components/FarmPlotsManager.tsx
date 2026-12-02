import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Layers3, Loader2, MapPin, Plus, Sprout, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { SUPPORTED_CROP_NAMES } from '../data/supportedCrops';
import { recordFarmEvent } from '../lib/farmEvents';
import PlotVegetationHistory from './PlotVegetationHistory';
import PlotBoundaryEditor from './PlotBoundaryEditor';

type PlotRow = {
  id: string;
  label: string;
  boundary_status: 'needs_boundary' | 'mapped';
  mapping_method: 'point' | 'gps_walk' | 'manual_draw';
  centroid_latitude: number;
  centroid_longitude: number;
  centroid_source: 'farm_point' | 'phone_gps' | 'gps_walk' | 'manual_draw';
  centroid_accuracy_m: number | null;
  area_acres: number | null;
  area_hectares: number | null;
  area_source: 'unknown' | 'gps_polygon' | 'farmer_reported';
  boundary_captured_at: string | null;
  boundary_point_count: number | null;
  boundary_mean_accuracy_m: number | null;
  boundary_geojson: { type: 'Polygon'; coordinates: number[][][] } | null;
  boundary_validation_status: 'unverified' | 'valid' | 'needs_review';
  created_at: string;
};

type CropRow = { id: string; plot_id: string | null; crop_name: string };

type Props = {
  userId: string;
  farmId: string;
  farmLabel: string;
  farmLocation: string;
  farmLatitude: number;
  farmLongitude: number;
  onClose: () => void;
  activePlotId: string | null;
  onSelectPlot: (plot: PlotRow, cropName: string) => void;
  embedded?: boolean;
};

export default function FarmPlotsManager({ userId, farmId, farmLabel, farmLocation, farmLatitude, farmLongitude, onClose, activePlotId, onSelectPlot, embedded = false }: Props) {
  const [plots, setPlots] = useState<PlotRow[]>([]);
  const [crops, setCrops] = useState<CropRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [label, setLabel] = useState('');
  const [selectedCropNames, setSelectedCropNames] = useState<string[]>([SUPPORTED_CROP_NAMES[0] || 'Maize']);
  const [cropDetails, setCropDetails] = useState<Record<string, { variety: string; plantingDate: string; plantingDateType: 'actual' | 'planned'; inputSource: string; fertiliserManureApplied: string }>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const [plotResult, cropResult] = await Promise.all([
      supabase.from('farm_plots').select('id,label,boundary_status,mapping_method,centroid_latitude,centroid_longitude,centroid_source,centroid_accuracy_m,area_acres,area_hectares,area_source,boundary_captured_at,boundary_point_count,boundary_mean_accuracy_m,boundary_geojson,boundary_validation_status,created_at').eq('farm_id', farmId).eq('user_id', userId).order('created_at', { ascending: true }),
      supabase.from('farm_crops').select('id,plot_id,crop_name').eq('farm_id', farmId).eq('user_id', userId).eq('is_active', true).order('created_at', { ascending: true }),
    ]);
    if (plotResult.error || cropResult.error) {
      setError('Could not load your farm plots. Check your connection and try again.');
    } else {
      setPlots((plotResult.data || []) as PlotRow[]);
      setCrops((cropResult.data || []) as CropRow[]);
      setError('');
    }
    setLoading(false);
  }, [farmId, userId]);

  useEffect(() => { void load(); }, [load]);

  const updateCropDetail = (name: string, field: string, value: string) => setCropDetails(current => ({
    ...current,
    [name]: { variety: '', plantingDate: '', plantingDateType: 'actual', inputSource: 'unknown', fertiliserManureApplied: '', ...current[name], [field]: value },
  }));
  const toggleCrop = (name: string) => setSelectedCropNames(current => current.includes(name) ? current.filter(item => item !== name) : [...current, name]);
  const resetForm = () => {
    setLabel('');
    setSelectedCropNames([SUPPORTED_CROP_NAMES[0] || 'Maize']);
    setCropDetails({});
    setShowAdd(false);
    setError('');
    setNotice('');
  };

  const savePlot = async () => {
    if (!label.trim()) { setError('Give this plot a name.'); return; }
    if (selectedCropNames.length === 0) { setError('Select at least one crop for this plot.'); return; }
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      // A plot belongs to this farm. Until plot mapping is introduced, it inherits
      // the farm's saved point only as geographic context, never as a plot boundary.
      const { data: plot, error: plotError } = await supabase.from('farm_plots').insert({
        user_id: userId,
        farm_id: farmId,
        label: label.trim().slice(0, 80),
        boundary_geojson: null,
        boundary_status: 'needs_boundary',
        mapping_method: 'point',
        centroid_latitude: farmLatitude,
        centroid_longitude: farmLongitude,
        centroid_source: 'farm_point',
        centroid_accuracy_m: null,
        area_acres: null,
        area_hectares: null,
      }).select('id').single();
      if (plotError || !plot) throw plotError || new Error('Could not create this plot.');

      const cropRows = selectedCropNames.map(name => {
        const detail = cropDetails[name] || { variety: '', plantingDate: '', plantingDateType: 'actual' as const, inputSource: 'unknown', fertiliserManureApplied: '' };
        return {
          user_id: userId, farm_id: farmId, plot_id: plot.id, crop_name: name, is_active: true,
          variety: detail.variety.trim() || null, planting_date: detail.plantingDate || null,
          planting_date_type: detail.plantingDateType, input_source: detail.inputSource || 'unknown',
          fertiliser_manure_applied: detail.fertiliserManureApplied.trim() || null,
        };
      });
      const { data: savedCrops, error: cropError } = await supabase.from('farm_crops').insert(cropRows).select('id,crop_name');
      if (cropError || !savedCrops || savedCrops.length !== cropRows.length) {
        await supabase.from('farm_plots').delete().eq('id', plot.id).eq('farm_id', farmId).eq('user_id', userId);
        throw cropError || new Error('Could not register all crops for this plot.');
      }

      await recordFarmEvent({
        userId, farmId, plotId: plot.id, eventType: 'crop_update', source: 'farmer',
        sourceRecordType: 'farm_crops', sourceRecordId: savedCrops[0]?.id,
        payload: { action: 'plot_and_crops_registered', plot_label: label.trim(), crop_names: selectedCropNames, boundary_status: 'needs_boundary', location_source: 'inherited_farm_point' },
      });
      const created: PlotRow = {
        id: plot.id, label: label.trim(), boundary_status: 'needs_boundary', mapping_method: 'point',
        centroid_latitude: farmLatitude, centroid_longitude: farmLongitude, centroid_source: 'farm_point',
        centroid_accuracy_m: null, area_acres: null, area_hectares: null, area_source: 'unknown', boundary_captured_at: null, boundary_point_count: null, boundary_mean_accuracy_m: null, boundary_geojson: null, boundary_validation_status: 'unverified', created_at: new Date().toISOString(),
      };
      setNotice('Plot and crops saved under this farm.');
      await load();
      onSelectPlot(created, selectedCropNames[0] || '');
      resetForm();
    } catch (cause) {
      console.error('Could not save farm plot:', cause);
      setError(cause instanceof Error ? cause.message : 'Could not save this plot. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const cropNamesFor = (plotId: string) => crops.filter(crop => crop.plot_id === plotId).map(crop => crop.crop_name);

  return <div className={embedded ? "w-full" : "fixed inset-0 z-50 overflow-y-auto bg-[#f1ebdc]"}>
    <div className={embedded ? "w-full" : "mx-auto min-h-full w-full max-w-xl px-4 py-6 sm:px-6"}>
      <header className="mb-5 flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]"><Layers3 className="h-5 w-5 text-[#285b40]"/></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Inside {farmLabel}</p>
          <h1 className="mt-1 text-xl font-semibold text-[#1d2d27]">Plots on this farm</h1>
          <p className="mt-1 text-xs leading-5 text-[#66746b]">Each plot keeps its own crops and growing history.</p>
        </div>
        {!embedded && <button onClick={onClose} aria-label="Close plots" className="rounded-full p-2 text-[#66746b]"><X className="h-5 w-5"/></button> }
      </header>

      {!embedded && <section className="mb-4 rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white"><MapPin className="h-4 w-4 text-[#285b40]"/></span>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[#879188]">Parent farm location</p>
            <p className="mt-1 text-sm font-semibold text-[#1d2d27]">{farmLocation}</p>
            <p className="mt-1 text-[11px] leading-5 text-[#66746b]">Plots belong to this farm and inherit this location as a starting reference. You do not need to enter the farm location again.</p>
          </div>
        </div>
      </section>}

      {notice && <p role="status" className="mb-3 rounded-xl bg-[#e7eddf] p-3 text-xs text-[#285b40]">{notice}</p>}
      {error && <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}

      {loading ? <div className="py-12 text-center text-sm text-[#66746b]"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin"/>Loading plots…</div> :
        <div className="space-y-3">
          {plots.map(plot => <article key={plot.id} className="min-w-0 overflow-hidden rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-3 sm:p-4">
            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white"><Sprout className="h-4 w-4 text-[#285b40]"/></span>
              <div className="min-w-0 w-full flex-1">
                <h2 className="break-words font-semibold text-[#1d2d27]">{plot.label}</h2>
                <p className="mt-1 text-xs text-[#66746b]">{cropNamesFor(plot.id).join(', ') || 'No crop linked yet'}</p>
                <p className="mt-1 text-[11px] text-[#879188]">{plot.boundary_validation_status === 'needs_review' ? 'Saved boundary needs correction' : plot.boundary_status === 'mapped' ? (plot.mapping_method === 'gps_walk' ? 'Boundary recorded by GPS walk' : 'Legacy boundary · review capture method') : plot.centroid_source === 'phone_gps' ? `GPS point only · accuracy ±${Math.round(plot.centroid_accuracy_m ?? 0)} m` : 'Uses parent farm location · plot boundary not mapped'}</p>
                {plot.area_acres !== null && <p className="mt-1 text-xs text-[#52645a]">{plot.area_source === 'farmer_reported' ? 'Farmer estimate · ' : 'Approx. '}{Number(plot.area_acres).toFixed(2)} acres · {Number(plot.area_hectares || 0).toFixed(2)} hectares</p>}
                <PlotBoundaryEditor
                  plotId={plot.id}
                  farmId={farmId}
                  userId={userId}
                  center={[plot.centroid_latitude, plot.centroid_longitude]}
                  initialBoundary={plot.boundary_geojson}
                  validationStatus={plot.boundary_validation_status}
                  onSaved={() => { void load(); }}
                />
                {plot.boundary_status === 'mapped' && plot.boundary_validation_status === 'valid' && <PlotVegetationHistory plotId={plot.id} />}
                <button type="button" onClick={()=>onSelectPlot(plot,cropNamesFor(plot.id)[0] || '')} className={activePlotId===plot.id ? 'mt-2 rounded-lg bg-[#174432] px-3 py-2 text-[11px] font-semibold text-white' : 'mt-2 rounded-lg border border-[#c6d4c0] bg-white px-3 py-2 text-[11px] font-semibold text-[#285b40]'}>{activePlotId===plot.id ? 'Currently selected' : 'Select this plot'}</button>
              </div>
              <span className={plot.boundary_status === 'mapped' ? 'self-start rounded-full bg-[#e7eddf] px-2 py-1 text-[10px] font-semibold text-[#285b40]' : 'self-start rounded-full bg-[#f5ebd2] px-2 py-1 text-[10px] font-semibold text-[#8b6531]'}>
                {plot.boundary_validation_status === 'needs_review' ? 'Needs review' : plot.boundary_status === 'mapped' ? 'Mapped' : 'Needs mapping'}
              </span>
            </div>
          </article>)}
          {plots.length === 0 && <p className="rounded-xl bg-[#faf7ef] p-4 text-sm text-[#66746b]">No plots have been added to this farm yet.</p>}
        </div>}

      {!showAdd ? <button onClick={() => { setShowAdd(true); setError(''); setNotice(''); }} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#174432] px-4 py-3.5 text-sm font-semibold text-white"><Plus className="h-4 w-4"/>Add a plot</button> :
        <section className="mt-4 rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
          <h2 className="font-semibold text-[#1d2d27]">Add a plot to {farmLabel}</h2>
          <p className="mt-1 text-xs leading-5 text-[#66746b]">Give this section of your farm a name and register what grows there. You can record its GPS boundary after creating it.</p>
          <label className="mt-3 block text-xs font-semibold text-[#52645a]">Plot name</label>
          <input value={label} onChange={event => setLabel(event.target.value)} maxLength={80} placeholder="e.g. Upper field" className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm text-[#1d2d27]"/>
          <fieldset className="mt-3">
            <legend className="block text-xs font-semibold text-[#52645a]">What crops grow on this plot? Select all that apply.</legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {SUPPORTED_CROP_NAMES.map(name => <label key={name} className="flex items-center gap-2 rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm text-[#1d2d27]"><input type="checkbox" checked={selectedCropNames.includes(name)} onChange={() => toggleCrop(name)} className="h-4 w-4 accent-[#174432]"/><span>{name}</span></label>)}
            </div>
          </fieldset>
          {selectedCropNames.map(name => {
            const detail = cropDetails[name] || { variety: '', plantingDate: '', plantingDateType: 'actual' as const, inputSource: 'unknown', fertiliserManureApplied: '' };
            return <div key={name} className="mt-4 rounded-xl border border-[#e6dcc8] bg-white p-3">
              <h3 className="text-sm font-semibold text-[#174432]">{name} details</h3>
              <label className="mt-3 block text-xs font-semibold text-[#52645a]">Variety (if known)</label>
              <input value={detail.variety} onChange={event => updateCropDetail(name, 'variety', event.target.value)} placeholder="Variety or leave blank" className="mt-1 w-full rounded-xl border border-[#e6dcc8] px-3 py-2.5 text-sm"/>
              <label className="mt-3 block text-xs font-semibold text-[#52645a]">Planting date (optional)</label>
              <input type="date" value={detail.plantingDate} onChange={event => updateCropDetail(name, 'plantingDate', event.target.value)} className="mt-1 w-full rounded-xl border border-[#e6dcc8] px-3 py-2.5 text-sm"/>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => updateCropDetail(name, 'plantingDateType', 'actual')} className={detail.plantingDateType === 'actual' ? 'rounded-lg bg-[#174432] px-3 py-2 text-xs font-semibold text-white' : 'rounded-lg border border-[#e6dcc8] px-3 py-2 text-xs'}>Already planted</button>
                <button type="button" onClick={() => updateCropDetail(name, 'plantingDateType', 'planned')} className={detail.plantingDateType === 'planned' ? 'rounded-lg bg-[#174432] px-3 py-2 text-xs font-semibold text-white' : 'rounded-lg border border-[#e6dcc8] px-3 py-2 text-xs'}>Planning to plant</button>
              </div>
              <label className="mt-3 block text-xs font-semibold text-[#52645a]">Where do you get {name.toLowerCase()} seed/seedlings?</label>
              <select value={detail.inputSource} onChange={event => updateCropDetail(name, 'inputSource', event.target.value)} className="mt-1 w-full rounded-xl border border-[#e6dcc8] px-3 py-2.5 text-sm"><option value="unknown">Not sure / skip</option><option value="shop">Agro-input shop</option><option value="cooperative">Cooperative</option><option value="nursery">Nursery / seedling supplier</option><option value="saved_seed">My own saved seed</option><option value="other">Other source</option></select>
              <label className="mt-3 block text-xs font-semibold text-[#52645a]">Fertiliser or manure used (optional)</label>
              <input value={detail.fertiliserManureApplied} onChange={event => updateCropDetail(name, 'fertiliserManureApplied', event.target.value)} placeholder="Name it, or leave blank" className="mt-1 w-full rounded-xl border border-[#e6dcc8] px-3 py-2.5 text-sm"/>
            </div>;
          })}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" onClick={resetForm} disabled={saving} className="rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm font-semibold text-[#52645a]">Cancel</button>
            <button type="button" onClick={() => void savePlot()} disabled={saving || !label.trim() || selectedCropNames.length === 0} className="rounded-xl bg-[#174432] px-3 py-3 text-sm font-semibold text-white disabled:opacity-50">{saving ? <Loader2 className="mx-auto h-4 w-4 animate-spin"/> : <><CheckCircle2 className="mr-1 inline h-4 w-4"/>Save plot</>}</button>
          </div>
        </section>}
    </div>
  </div>;
}
