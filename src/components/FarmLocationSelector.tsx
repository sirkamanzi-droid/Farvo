import { useEffect, useMemo, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';

type AdminUnit = { id: string; name: string; level?: string; village?: string; parish?: string; parish_id?: string; subcounty?: string };
type DistrictFeature = { properties?: { id?: string }; geometry?: { type: string; coordinates: any } };
type DistrictRecord = { id: string; name: string; region_id: string; confidence?: string };

export type FarmAdministrativeLocation = {
  districtId: string;
  districtName: string;
  region: 'Central' | 'Eastern' | 'Northern' | 'Western';
  subcountyId: string;
  subcountyName: string;
  parishId: string | null;
  villageName: string;
  latitude: number;
  longitude: number;
  locationLabel: string;
};

let districtFeaturesPromise: Promise<DistrictFeature[]> | null = null;
async function loadDistrictFeatures(): Promise<DistrictFeature[]> {
  if (!districtFeaturesPromise) {
    districtFeaturesPromise = fetch('/api/uganda-data/geo/districts')
      .then(response => {
        if (!response.ok) throw new Error('Could not load district reference coordinates.');
        return response.json();
      })
      .then(data => Array.isArray(data?.features) ? data.features : []);
  }
  return districtFeaturesPromise;
}

function ringCentroid(ring: number[][]): { x: number; y: number; weight: number } | null {
  let twiceArea = 0, x = 0, y = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    const cross = x1 * y2 - x2 * y1;
    twiceArea += cross;
    x += (x1 + x2) * cross;
    y += (y1 + y2) * cross;
  }
  if (Math.abs(twiceArea) < 1e-12) return null;
  return { x: x / (3 * twiceArea), y: y / (3 * twiceArea), weight: Math.abs(twiceArea) / 2 };
}

function geometryCentroid(geometry: DistrictFeature['geometry']): { latitude: number; longitude: number } | null {
  if (!geometry) return null;
  const polygons: number[][][][] = geometry.type === 'Polygon'
    ? [geometry.coordinates as number[][][]]
    : geometry.type === 'MultiPolygon' ? geometry.coordinates as number[][][][] : [];
  let totalWeight = 0, x = 0, y = 0;
  for (const polygon of polygons) {
    const centroid = ringCentroid(polygon[0] || []);
    if (!centroid) continue;
    x += centroid.x * centroid.weight;
    y += centroid.y * centroid.weight;
    totalWeight += centroid.weight;
  }
  return totalWeight ? { latitude: y / totalWeight, longitude: x / totalWeight } : null;
}

function titleCase(value: string): 'Central' | 'Eastern' | 'Northern' | 'Western' {
  const key = value.replace(/^region:/, '').toLowerCase();
  if (key === 'central' || key === 'eastern' || key === 'northern' || key === 'western') {
    return key[0].toUpperCase() + key.slice(1) as 'Central' | 'Eastern' | 'Northern' | 'Western';
  }
  return 'Western';
}

type Props = {
  initialDistrictId?: string | null;
  initialSubcountyId?: string | null;
  initialDistrictName?: string | null;
  initialSubcountyName?: string | null;
  initialVillage?: string | null;
  onChange: (location: FarmAdministrativeLocation | null) => void;
};

export default function FarmLocationSelector({ initialDistrictId, initialSubcountyId, initialDistrictName, initialSubcountyName, initialVillage, onChange }: Props) {
  const [districts, setDistricts] = useState<DistrictRecord[]>([]);
  const [subcounties, setSubcounties] = useState<AdminUnit[]>([]);
  const [villages, setVillages] = useState<AdminUnit[]>([]);
  const [districtId, setDistrictId] = useState(initialDistrictId || '');
  const [subcountyId, setSubcountyId] = useState(initialSubcountyId || '');
  const [villageQuery, setVillageQuery] = useState(initialVillage || '');
  const [selectedVillage, setSelectedVillage] = useState<AdminUnit | null>(null);
  const [restoreInitialVillage, setRestoreInitialVillage] = useState(Boolean(initialVillage));
  const [districtCentre, setDistrictCentre] = useState<{ latitude: number; longitude: number } | null>(null);
  const [loadingDistricts, setLoadingDistricts] = useState(true);
  const [loadingSubcounties, setLoadingSubcounties] = useState(false);
  const [loadingVillages, setLoadingVillages] = useState(false);
  const [error, setError] = useState('');

  const selectedDistrict = districts.find(item => item.id === districtId) || null;
  const selectedSubcounty = subcounties.find(item => item.id === subcountyId) || null;

  useEffect(() => {
    let cancelled = false;
    fetch('/api/uganda-data/districts')
      .then(response => {
        if (!response.ok) throw new Error('Location list is temporarily unavailable.');
        return response.json();
      })
      .then((data: DistrictRecord[]) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data.filter(item => item.confidence === 'verified' && item.id?.startsWith('district:')) : [];
        setDistricts(rows.sort((a, b) => a.name.localeCompare(b.name)));
        if (initialDistrictId && rows.some(item => item.id === initialDistrictId)) setDistrictId(initialDistrictId);
        else if (initialDistrictName) {
          const match = rows.find(item => item.name.toLowerCase() === initialDistrictName.toLowerCase());
          if (match) setDistrictId(match.id);
        }
      })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load districts.'); })
      .finally(() => { if (!cancelled) setLoadingDistricts(false); });
    return () => { cancelled = true; };
  }, [initialDistrictId, initialDistrictName]);

  useEffect(() => {
    if (!districtId) { setSubcounties([]); setSubcountyId(''); setSelectedVillage(null); setVillages([]); setDistrictCentre(null); onChange(null); return; }
    let cancelled = false;
    setLoadingSubcounties(true);
    setError('');
    const restoreSubcounty = districtId === initialDistrictId || selectedDistrict?.name.toLowerCase() === initialDistrictName?.toLowerCase();
    setSubcountyId(restoreSubcounty ? initialSubcountyId || '' : '');
    setSelectedVillage(null);
    setVillages([]);
    setDistrictCentre(null);
    Promise.all([
      fetch(`/api/uganda-data/units?level=subcounty&districtId=${encodeURIComponent(districtId)}&pageSize=500`).then(r => {
        if (!r.ok) throw new Error('Could not load subcounties for this district.');
        return r.json();
      }),
      loadDistrictFeatures(),
    ]).then(([units, features]) => {
      if (cancelled) return;
      const rows = Array.isArray(units?.items) ? units.items : [];
      setSubcounties(rows.filter((item: AdminUnit) => item.id && item.name).sort((a: AdminUnit, b: AdminUnit) => a.name.localeCompare(b.name)));
      const feature = features.find(item => item.properties?.id === districtId);
      setDistrictCentre(geometryCentroid(feature?.geometry));
      if (restoreSubcounty && initialSubcountyId && rows.some((item: AdminUnit) => item.id === initialSubcountyId)) setSubcountyId(initialSubcountyId);
      else if (restoreSubcounty && initialSubcountyName) {
        const match = rows.find((item: AdminUnit) => item.name.toLowerCase() === initialSubcountyName.toLowerCase());
        if (match) setSubcountyId(match.id);
      }
    }).catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load this district.'); })
      .finally(() => { if (!cancelled) setLoadingSubcounties(false); });
    return () => { cancelled = true; };
  }, [districtId, initialSubcountyId, initialSubcountyName, onChange]);

  useEffect(() => {
    if (!subcountyId || villageQuery.trim().length < 2) { setVillages([]); return; }
    let cancelled = false;
    const controller = new AbortController();
    setLoadingVillages(true);
    const params = new URLSearchParams({ level: 'village', districtId, subcountyId, q: villageQuery.trim(), pageSize: '100' });
    fetch(`/api/uganda-data/units?${params.toString()}`, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Could not search villages in this subcounty.');
        return response.json();
      })
      .then(data => {
        if (cancelled) return;
        const rows = Array.isArray(data?.items) ? data.items : [];
        const mapped = rows.map((item: any) => ({ ...item, name: item.village || item.name })).filter((item: AdminUnit) => item.name);
        setVillages(mapped);
        if (restoreInitialVillage && initialVillage) {
          const exact = mapped.find((item: AdminUnit) => item.name.toLowerCase() === initialVillage.toLowerCase());
          if (exact) { setSelectedVillage(exact); setVillageQuery(exact.name); }
          setRestoreInitialVillage(false);
        }
      })
      .catch(reason => { if (!cancelled && reason?.name !== 'AbortError') setError(reason instanceof Error ? reason.message : 'Could not search villages.'); })
      .finally(() => { if (!cancelled) setLoadingVillages(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [districtId, subcountyId, villageQuery, initialVillage, restoreInitialVillage]);

  useEffect(() => {
    if (!selectedDistrict || !selectedSubcounty || !selectedVillage || !districtCentre) { onChange(null); return; }
    onChange({
      districtId: selectedDistrict.id,
      districtName: selectedDistrict.name,
      region: titleCase(selectedDistrict.region_id),
      subcountyId: selectedSubcounty.id,
      subcountyName: selectedSubcounty.name,
      parishId: selectedVillage.parish_id || null,
      villageName: selectedVillage.name,
      latitude: districtCentre.latitude,
      longitude: districtCentre.longitude,
      locationLabel: `${selectedVillage.name}, ${selectedSubcounty.name}, ${selectedDistrict.name}, Uganda`,
    });
  }, [selectedDistrict, selectedSubcounty, selectedVillage, districtCentre, onChange]);

  const chooseDistrict = (value: string) => {
    setRestoreInitialVillage(false);
    setDistrictId(value);
    setSubcountyId('');
    setVillageQuery('');
    setSelectedVillage(null);
    onChange(null);
  };

  const chooseSubcounty = (value: string) => {
    setRestoreInitialVillage(false);
    setSubcountyId(value);
    setVillageQuery('');
    setSelectedVillage(null);
    setVillages([]);
    onChange(null);
  };

  const options = useMemo(() => villages.slice(0, 100), [villages]);

  return <section className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
    <div className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]"><MapPin className="h-5 w-5 text-[#285b40]"/></span>
      <div><h2 className="font-semibold text-[#1d2d27]">Where is this farm?</h2><p className="mt-1 text-xs leading-5 text-[#66746b]">Choose the farm's district, subcounty and village. You do not need to be at the farm to register it.</p></div>
    </div>
    <label className="mt-4 block text-xs font-semibold text-[#52645a]">District</label>
    <select value={districtId} onChange={event => chooseDistrict(event.target.value)} disabled={loadingDistricts} className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm">
      <option value="">{loadingDistricts ? 'Loading districts…' : 'Select district'}</option>
      {districts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    <label className="mt-4 block text-xs font-semibold text-[#52645a]">Subcounty / Town Council / Division</label>
    <select value={subcountyId} onChange={event => chooseSubcounty(event.target.value)} disabled={!districtId || loadingSubcounties} className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm">
      <option value="">{loadingSubcounties ? 'Loading subcounties…' : 'Select subcounty'}</option>
      {subcounties.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    <label className="mt-4 block text-xs font-semibold text-[#52645a]">Village</label>
    <div className="relative mt-1">
      <Search className="absolute left-3 top-3 h-4 w-4 text-[#879188]"/>
      <input value={villageQuery} onChange={event => { setVillageQuery(event.target.value); setSelectedVillage(null); }} disabled={!subcountyId} placeholder={subcountyId ? 'Type at least 2 letters to find your village' : 'Select a subcounty first'} className="w-full rounded-xl border border-[#e6dcc8] bg-white py-3 pl-9 pr-3 text-sm"/>
    </div>
    {loadingVillages && <p className="mt-2 flex items-center gap-2 text-xs text-[#66746b]"><Loader2 className="h-3.5 w-3.5 animate-spin"/>Searching villages…</p>}
    {options.length > 0 && !selectedVillage && <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-[#e6dcc8] bg-white">{options.map((item, index) => <button key={item.parish_id + ':' + item.name + ':' + index} type="button" onClick={() => { setSelectedVillage(item); setVillageQuery(item.name); setVillages([]); }} className="block w-full border-b border-[#f0eadf] px-3 py-2.5 text-left text-sm text-[#1d2d27] last:border-0 hover:bg-[#e7eddf]">{item.name}</button>)}</div>}
    {selectedVillage && <p className="mt-2 rounded-xl bg-[#e7eddf] px-3 py-2 text-xs font-semibold text-[#285b40]">Selected: {selectedVillage.name}</p>}
    {error && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}
    <p className="mt-3 text-[10px] text-[#879188]">Administrative location reference: uganda-locale, compiled from Electoral Commission and UBOS sources (CC BY 4.0).</p>
    {selectedDistrict && selectedSubcounty && selectedVillage && <p className="mt-3 text-[11px] leading-5 text-[#7b867d]">Location saved to village level. Weather coordinates use the district's geographic centre until a verified subcounty or village location reference is available.</p>}
  </section>;
}
