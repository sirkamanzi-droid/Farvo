import { useEffect, useMemo, useState } from 'react';
import { Loader2, MapPin } from 'lucide-react';

type AdminUnit = { id: string; name: string };
type GeoFeature = {
  properties?: { id?: string };
  geometry?: { type: string; coordinates: any };
};
type DistrictRecord = { id: string; name: string; region_id: string; confidence?: string };

export type FarmAdministrativeLocation = {
  districtId: string;
  districtName: string;
  region: 'Central' | 'Eastern' | 'Northern' | 'Western';
  subcountyId: string | null;
  subcountyName: string;
  parishName: string | null;
  villageName: string | null;
  latitude: number;
  longitude: number;
  locationLabel: string;
  verificationStatus: 'verified' | 'location_unverified';
};

let districtFeaturesPromise: Promise<GeoFeature[]> | null = null;
let subcountyFeaturesPromise: Promise<GeoFeature[]> | null = null;

async function loadFeatures(level: 'districts' | 'subcounties'): Promise<GeoFeature[]> {
  const cached = level === 'districts' ? districtFeaturesPromise : subcountyFeaturesPromise;
  if (cached) return cached;
  const request = fetch(`/api/uganda-data/geo/${level}`)
    .then(response => {
      if (!response.ok) throw new Error('Could not load location reference coordinates.');
      return response.json();
    })
    .then(data => Array.isArray(data?.features) ? data.features as GeoFeature[] : []);
  if (level === 'districts') districtFeaturesPromise = request;
  else subcountyFeaturesPromise = request;
  return request;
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

function geometryCentroid(geometry?: GeoFeature['geometry']): { latitude: number; longitude: number } | null {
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

function regionName(value: string): 'Central' | 'Eastern' | 'Northern' | 'Western' {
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
  initialParish?: string | null;
  initialVillage?: string | null;
  onChange: (location: FarmAdministrativeLocation | null) => void;
};

export default function FarmLocationSelector({ initialDistrictId, initialSubcountyId, initialDistrictName, initialSubcountyName, initialParish, initialVillage, onChange }: Props) {
  const [districts, setDistricts] = useState<DistrictRecord[]>([]);
  const [subcounties, setSubcounties] = useState<AdminUnit[]>([]);
  const [districtId, setDistrictId] = useState(initialDistrictId || '');
  const [subcountyChoice, setSubcountyChoice] = useState(initialSubcountyId || '');
  const [unlistedName, setUnlistedName] = useState('');
  const [parishOrArea, setParishOrArea] = useState(initialParish || '');
  const [villageName, setVillageName] = useState(initialVillage || '');
  const [districtCentre, setDistrictCentre] = useState<{ latitude: number; longitude: number } | null>(null);
  const [subcountyCentres, setSubcountyCentres] = useState<Map<string, { latitude: number; longitude: number }>>(new Map());
  const [loadingDistricts, setLoadingDistricts] = useState(true);
  const [loadingSubcounties, setLoadingSubcounties] = useState(false);
  const [loadingCentres, setLoadingCentres] = useState(false);
  const [error, setError] = useState('');

  const selectedDistrict = districts.find(item => item.id === districtId) || null;
  const selectedSubcounty = subcounties.find(item => item.id === subcountyChoice) || null;
  const unlisted = subcountyChoice === '__unlisted__';
  const unknown = subcountyChoice === '__unknown__';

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
    if (!districtId) {
      setSubcounties([]);
      setSubcountyChoice('');
      setDistrictCentre(null);
      setSubcountyCentres(new Map());
      onChange(null);
      return;
    }
    let cancelled = false;
    setLoadingSubcounties(true);
    setError('');
    const restore = districtId === initialDistrictId || selectedDistrict?.name.toLowerCase() === initialDistrictName?.toLowerCase();
    setSubcountyChoice(restore ? initialSubcountyId || '' : '');
    Promise.all([
      fetch(`/api/uganda-data/units?level=subcounty&districtId=${encodeURIComponent(districtId)}&pageSize=500`).then(response => {
        if (!response.ok) throw new Error('Could not load subcounties for this district.');
        return response.json();
      }),
      loadFeatures('districts'),
    ]).then(([units, features]) => {
      if (cancelled) return;
      const rows = Array.isArray(units?.items) ? units.items.filter((item: AdminUnit) => item.id && item.name) : [];
      setSubcounties(rows.sort((a: AdminUnit, b: AdminUnit) => a.name.localeCompare(b.name)));
      const centre = geometryCentroid(features.find(item => item.properties?.id === districtId)?.geometry);
      setDistrictCentre(centre);
      if (restore && initialSubcountyId && rows.some((item: AdminUnit) => item.id === initialSubcountyId)) setSubcountyChoice(initialSubcountyId);
      else if (restore && initialSubcountyName) {
        const match = rows.find((item: AdminUnit) => item.name.toLowerCase() === initialSubcountyName.toLowerCase());
        if (match) setSubcountyChoice(match.id);
        else if (initialSubcountyName.toLowerCase() === 'to be confirmed') setSubcountyChoice('__unknown__');
        else if (initialSubcountyName) { setSubcountyChoice('__unlisted__'); setUnlistedName(initialSubcountyName); }
      }
    }).catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load this district.'); })
      .finally(() => { if (!cancelled) setLoadingSubcounties(false); });
    return () => { cancelled = true; };
  }, [districtId, initialSubcountyId, initialSubcountyName, initialDistrictId, initialDistrictName, onChange, selectedDistrict?.name]);

  useEffect(() => {
    if (!districtId || !subcountyChoice || subcountyChoice.startsWith('__')) {
      setSubcountyCentres(new Map());
      return;
    }
    let cancelled = false;
    setLoadingCentres(true);
    loadFeatures('subcounties').then(features => {
      if (cancelled) return;
      const centres = new Map<string, { latitude: number; longitude: number }>();
      for (const feature of features) {
        const id = feature.properties?.id;
        if (!id) continue;
        const centre = geometryCentroid(feature.geometry);
        if (centre) centres.set(id, centre);
      }
      setSubcountyCentres(centres);
    }).catch(() => {
      if (!cancelled) setSubcountyCentres(new Map());
    }).finally(() => { if (!cancelled) setLoadingCentres(false); });
    return () => { cancelled = true; };
  }, [districtId, subcountyChoice]);

  useEffect(() => {
    if (!selectedDistrict || !subcountyChoice || !districtCentre) { onChange(null); return; }
    if (unlisted && !unlistedName.trim()) { onChange(null); return; }
    const verified = Boolean(selectedSubcounty);
    const name = selectedSubcounty?.name || (unlisted ? unlistedName.trim() : 'To be confirmed');
    const centre = verified ? subcountyCentres.get(subcountyChoice) || districtCentre : districtCentre;
    onChange({
      districtId: selectedDistrict.id,
      districtName: selectedDistrict.name,
      region: regionName(selectedDistrict.region_id),
      subcountyId: selectedSubcounty?.id || null,
      subcountyName: name,
      parishName: parishOrArea.trim() || null,
      villageName: villageName.trim() || null,
      latitude: centre.latitude,
      longitude: centre.longitude,
      locationLabel: [villageName.trim(), parishOrArea.trim(), name, selectedDistrict.name, 'Uganda'].filter(Boolean).join(', '),
      verificationStatus: verified ? 'verified' : 'location_unverified',
    });
  }, [selectedDistrict, selectedSubcounty, subcountyChoice, districtCentre, subcountyCentres, unlisted, unlistedName, parishOrArea, villageName, onChange]);

  const chooseDistrict = (value: string) => {
    setDistrictId(value);
    setSubcountyChoice('');
    setUnlistedName('');
    setParishOrArea('');
    setVillageName('');
    onChange(null);
  };

  const chooseSubcounty = (value: string) => {
    setSubcountyChoice(value);
    setUnlistedName('');
    setParishOrArea('');
    setVillageName('');
    onChange(null);
  };

  const sortedSubcounties = useMemo(() => subcounties, [subcounties]);

  return <section className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
    <div className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]"><MapPin className="h-5 w-5 text-[#285b40]"/></span>
      <div><h2 className="font-semibold text-[#1d2d27]">Where is this farm?</h2><p className="mt-1 text-xs leading-5 text-[#66746b]">Choose the district and sub-county where this farm is located. You do not need to be at the farm to register it.</p></div>
    </div>
    <label className="mt-4 block text-xs font-semibold text-[#52645a]">District of Uganda <span className="text-rose-700">*</span></label>
    <select required value={districtId} onChange={event => chooseDistrict(event.target.value)} disabled={loadingDistricts} className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm">
      <option value="">{loadingDistricts ? 'Loading districts…' : 'Select district'}</option>
      {districts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    <label className="mt-4 block text-xs font-semibold text-[#52645a]">Sub-county <span className="text-rose-700">*</span></label>
    <select required value={subcountyChoice} onChange={event => chooseSubcounty(event.target.value)} disabled={!districtId || loadingSubcounties} className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm">
      <option value="">{loadingSubcounties ? 'Loading sub-counties…' : 'Select sub-county'}</option>
      {sortedSubcounties.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      <option value="__unlisted__">My sub-county is not listed</option>
      <option value="__unknown__">I don't know my sub-county yet</option>
    </select>
    {unlisted && <>
      <label className="mt-4 block text-xs font-semibold text-[#52645a]">Enter your sub-county name <span className="text-rose-700">*</span></label>
      <input required value={unlistedName} onChange={event => setUnlistedName(event.target.value)} placeholder="Type the sub-county name" className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/>
      <label className="mt-3 block text-xs font-semibold text-[#52645a]">Parish, trading centre or LC1 area (if known)</label>
      <input value={parishOrArea} onChange={event => setParishOrArea(event.target.value)} placeholder="Optional — helps your cooperative verify it" className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/>
      <p className="mt-2 text-xs leading-5 text-[#8a6a35]">This location will be marked unverified. Weather will use the district centre until it is reviewed.</p>
    </>}
    {unknown && <>
      <p className="mt-3 text-xs leading-5 text-[#66746b]">You can still use Omulimi. Add a parish, trading centre or LC1 area if you know it; your cooperative can help confirm the sub-county later.</p>
      <label className="mt-3 block text-xs font-semibold text-[#52645a]">Parish, trading centre or LC1 area (if known)</label>
      <input value={parishOrArea} onChange={event => setParishOrArea(event.target.value)} placeholder="Optional area name" className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/>
      <p className="mt-2 text-xs leading-5 text-[#8a6a35]">Sub-county marked “to be confirmed”. Weather will use the district centre.</p>
    </>}
    <label className="mt-4 block text-xs font-semibold text-[#52645a]">Village or trading centre (optional)</label>
    <input value={villageName} onChange={event => setVillageName(event.target.value)} placeholder="Enter the village where the farm is located" className="mt-1 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/>
    <p className="mt-1 text-[11px] leading-5 text-[#66746b]">If a reliable village coordinate is available, Omulimi will use it for the forecast. Otherwise it will use the sub-county location.</p>
    {loadingCentres && selectedSubcounty && <p className="mt-2 flex items-center gap-2 text-xs text-[#66746b]"><Loader2 className="h-3.5 w-3.5 animate-spin"/>Loading sub-county location…</p>}
    {error && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}
    <p className="mt-3 text-[10px] text-[#879188]">Administrative reference: Uganda Open Data / UBOS and uganda-locale, CC BY 4.0.</p>
    {selectedDistrict && selectedSubcounty && <p className="mt-3 text-[11px] leading-5 text-[#7b867d]">{subcountyCentres.has(selectedSubcounty.id) ? 'Weather will use this sub-county’s geographic centre.' : 'A sub-county centre is not available in the boundary dataset; weather will use the district centre.'}</p>}
  </section>;
}
