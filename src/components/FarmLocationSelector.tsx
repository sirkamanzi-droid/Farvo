import { useEffect, useMemo, useState } from 'react';
import { MapPin } from 'lucide-react';
import { DISTRICTS } from '../data/districts';

type AdminUnit = { id: string; name: string };
type DistrictRecord = { id: string; name: string; region_id: string; confidence?: string };
type Coordinates = { latitude: number; longitude: number };

export type FarmAdministrativeLocation = {
  districtId: string; districtName: string; region: 'Central' | 'Eastern' | 'Northern' | 'Western';
  subcountyId: string | null; subcountyName: string; parishName: string | null; villageName: string | null;
  latitude: number; longitude: number; locationLabel: string; verificationStatus: 'verified' | 'location_unverified';
};

const coordinateCache = new Map<string, Coordinates>();

async function resolveAdministrativeCentre(place: string, district?: string): Promise<Coordinates | null> {
  const normalise = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const key = [place, district || ''].map(normalise).join('|');
  const cached = coordinateCache.get(key);
  if (cached) return cached;
  const params = new URLSearchParams({ name: place, count: '100', language: 'en', format: 'json', countryCode: 'UG' });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const payload = await response.json();
    const placeKey = normalise(place), districtKey = district ? normalise(district) : '';
    const match = (Array.isArray(payload?.results) ? payload.results : []).find((item: any) => {
      if (item.country_code !== 'UG' || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude) || normalise(String(item.name || '')) !== placeKey) return false;
      if (!districtKey) return true;
      const admin = [item.admin1, item.admin2, item.admin3, item.admin4].filter((v: unknown): v is string => typeof v === 'string').map(normalise);
      return admin.some((v: string) => v === districtKey || v.includes(districtKey) || districtKey.includes(v));
    });
    if (!match) return null;
    const coordinates = { latitude: Number(match.latitude), longitude: Number(match.longitude) };
    coordinateCache.set(key, coordinates);
    return coordinates;
  } catch { return null; }
  finally { clearTimeout(timeout); }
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

export default function FarmLocationSelector({ initialDistrictId, initialSubcountyId, initialDistrictName, initialSubcountyName, onChange }: Props) {
  const [districts, setDistricts] = useState<DistrictRecord[]>([]);
  const [subcounties, setSubcounties] = useState<AdminUnit[]>([]);
  const [districtId, setDistrictId] = useState(initialDistrictId || '');
  const [subcountyChoice, setSubcountyChoice] = useState(initialSubcountyId || '');
  const [districtCentre, setDistrictCentre] = useState<Coordinates | null>(null);
  const [subcountyCentre, setSubcountyCentre] = useState<Coordinates | null>(null);
  const [retryVersion, setRetryVersion] = useState(0);
  const [loadingDistricts, setLoadingDistricts] = useState(true);
  const [loadingSubcounties, setLoadingSubcounties] = useState(false);
  const [error, setError] = useState('');

  const selectedDistrict = districts.find(item => item.id === districtId) || null;
  const selectedSubcounty = subcounties.find(item => item.id === subcountyChoice) || null;

  useEffect(() => {
    let cancelled = false;
    fetch('/api/uganda-data/districts')
      .then(response => {
        if (!response.ok) throw new Error('Location list is temporarily unavailable.');
        return response.json();
      })
      .then((data: DistrictRecord[]) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data.filter(item => item.id?.startsWith('district:') && item.name && item.confidence !== 'unverified') : [];
        if (!rows.length) throw new Error('The district service returned no usable districts. Please retry.');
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
  }, [initialDistrictId, initialDistrictName, retryVersion]);

  useEffect(() => {
    if (!districtId) {
      setSubcounties([]); setSubcountyChoice(''); setDistrictCentre(null); setSubcountyCentre(null); onChange(null); return;
    }
    let cancelled = false;
    setLoadingSubcounties(true); setError('');
    const restore = districtId === initialDistrictId || selectedDistrict?.name.toLowerCase() === initialDistrictName?.toLowerCase();
    setSubcountyChoice(restore ? initialSubcountyId || '' : '');
    fetch(`/api/uganda-data/units?level=subcounty&districtId=${encodeURIComponent(districtId)}&pageSize=500`)
      .then(response => {
        if (!response.ok) throw new Error('Could not load sub-counties for this district. Check your connection and retry.');
        return response.json();
      })
      .then(units => {
        if (cancelled) return;
        const rows = Array.isArray(units?.items) ? units.items.filter((item: AdminUnit) => item.id && item.name) : [];
        if (!rows.length) throw new Error('No sub-counties were returned for this district. Please retry.');
        setSubcounties(rows.sort((x: AdminUnit, y: AdminUnit) => x.name.localeCompare(y.name)));
        const knownDistrict = selectedDistrict ? DISTRICTS.find(item => item.name.toLowerCase() === selectedDistrict.name.toLowerCase()) : null;
        const knownCentre = knownDistrict && Number.isFinite(knownDistrict.latitude) && Number.isFinite(knownDistrict.longitude)
          ? { latitude: knownDistrict.latitude, longitude: knownDistrict.longitude } : null;
        setDistrictCentre(knownCentre);
        if (restore && initialSubcountyId && rows.some((item: AdminUnit) => item.id === initialSubcountyId)) setSubcountyChoice(initialSubcountyId);
        else if (restore && initialSubcountyName) {
          const match = rows.find((item: AdminUnit) => item.name.toLowerCase() === initialSubcountyName.toLowerCase());
          if (match) setSubcountyChoice(match.id);
        }
        // Resolve an uncommon district centre in the background; never hold up the
        // sub-county dropdown while the external geocoder responds.
        if (!knownCentre && selectedDistrict) {
          void resolveAdministrativeCentre(selectedDistrict.name).then(centre => {
            if (!cancelled) {
              setDistrictCentre(centre);
              if (!centre) setError('We could not locate this district automatically. Retry the lookup before saving the farm.');
            }
          });
        }
      }).catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load this district.'); })
      .finally(() => { if (!cancelled) setLoadingSubcounties(false); });
    return () => { cancelled = true; };
  }, [districtId, initialSubcountyId, initialSubcountyName, initialDistrictId, initialDistrictName, onChange, selectedDistrict?.name, retryVersion]);

  useEffect(() => {
    if (!selectedSubcounty || !selectedDistrict) { setSubcountyCentre(null); return; }
    let cancelled = false;
    setSubcountyCentre(null);
    resolveAdministrativeCentre(selectedSubcounty.name, selectedDistrict.name).then(centre => { if (!cancelled) setSubcountyCentre(centre); });
    return () => { cancelled = true; };
  }, [selectedSubcounty?.id, selectedDistrict?.name]);

  useEffect(() => {
    if (!selectedDistrict || !selectedSubcounty || !districtCentre) { onChange(null); return; }
    const centre = subcountyCentre || districtCentre;
    onChange({
      districtId: selectedDistrict.id, districtName: selectedDistrict.name, region: regionName(selectedDistrict.region_id),
      subcountyId: selectedSubcounty.id, subcountyName: selectedSubcounty.name,
      parishName: null, villageName: null, latitude: centre.latitude, longitude: centre.longitude,
      locationLabel: `${selectedSubcounty.name}, ${selectedDistrict.name}, Uganda`, verificationStatus: 'verified',
    });
  }, [selectedDistrict, selectedSubcounty, districtCentre, subcountyCentre, onChange]);

  const chooseDistrict = (value: string) => {
    setDistrictId(value);
    setSubcountyChoice('');
    setSubcountyCentre(null);
    onChange(null);
  };

  const chooseSubcounty = (value: string) => {
    setSubcountyChoice(value);
    setSubcountyCentre(null);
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
    </select>
    {error && <div role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700"><p>{error}</p><button type="button" onClick={() => setRetryVersion(value => value + 1)} className="mt-2 font-semibold underline">Retry location lookup</button></div>}
    <p className="mt-3 text-[10px] text-[#879188]">Weather uses a matched sub-county location when available; otherwise it uses the district centre.</p>
  </section>;
}
