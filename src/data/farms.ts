import { supabase } from '../lib/supabase';
import { recordFarmEvent } from '../lib/farmEvents';
import { DISTRICTS } from './districts';
import { Farm, District } from '../types';

export type FarmQuestionnaireInput = {
  yearsFarmedLand: string;
  previousSeasonCrops: string[];
  seasonBeforePreviousCrops: string[];
  waterPoolsAfterRain: boolean | null;
  waterAccess: string;
  biggestChallenge?: string | null;
};

export type FarmCropDetailsInput = {
  cropName: string;
  cropId?: string | null;
  varietyId?: string | null;
  variety: string | null;
  plantingDate: string | null;
  areaSharePercent: number | null;
  inputSource: string | null;
  fertiliserManureApplied: string | null;
  growthStage?: string | null;
};

export type FarmLivestockInput = {
  species: string;
  animalCount: number | null;
  ageGroup: string | null;
  cattleStatus: string | null;
  vaccinatedThisYear: boolean | null;
  vaccinationDetails: string | null;
};

export type FarmPlotBoundary = {
  coordinates: [number, number][];
  centroidLatitude: number;
  centroidLongitude: number;
  areaAcres: number;
  areaHectares: number;
  mappingMethod: 'gps_walk' | 'manual_draw';
};

const legacyStorageKey = (userId: string) => `omulimi_farms:${userId}`;
const temporaryFarmId = () => `farm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

type FarmLocationRow = {
  farm_id: string;
  district_id: string;
  district_name: string;
  region: District['region'];
  latitude: number;
  longitude: number;
  location_accuracy_m: number | null;
  location_source: FarmRow['location_source'];
  location_captured_at: string | null;
  location_label: string | null;
  subcounty: string | null;
  parish: string | null;
  village: string | null;
  district_unit_id: string | null;
  subcounty_unit_id: string | null;
  parish_unit_id: string | null;
  village_unit_id: string | null;
  verification_status: FarmRow['location_verification_status'];
};

type FarmRow = {
  id: string;
  label: string;
  crop: string;
  district_id: string;
  district_name: string;
  region: District['region'];
  latitude: number;
  longitude: number;
  location_accuracy_m: number | null;
  location_source: 'phone_gps' | 'manual_pin' | 'legacy_district' | 'administrative_area';
  district_unit_id: string | null;
  subcounty_unit_id: string | null;
  parish_unit_id: string | null;
  village_unit_id: string | null;
  location_captured_at: string | null;
  location_label: string | null;
  village: string | null;
  parish: string | null;
  subcounty: string | null;
  farmer_role: NonNullable<Farm['farmerRole']>;
  farm_size_value: number | null;
  farm_size_unit: string | null;
  biggest_challenge: string | null;
  location_verification_status: 'verified' | 'location_unverified' | 'legacy';
};

function fromRow(row: FarmRow): Farm {
  const knownDistrict = DISTRICTS.find((district) => district.id === row.district_id);
  const district: District = knownDistrict ?? {
    id: row.district_id,
    name: row.district_name,
    region: row.region,
    latitude: row.latitude,
    longitude: row.longitude,
    mainCrops: [],
    description: '',
  };
  return {
    id: row.id, label: row.label, crop: row.crop, district,
    latitude: Number(row.latitude), longitude: Number(row.longitude),
    locationAccuracyM: row.location_accuracy_m,
    locationSource: row.location_source || 'legacy_district',
    districtUnitId: row.district_unit_id ?? null,
    subcountyUnitId: row.subcounty_unit_id ?? null,
    parishUnitId: row.parish_unit_id ?? null,
    villageUnitId: row.village_unit_id ?? null,
    locationCapturedAt: row.location_captured_at,
    locationLabel: row.location_label,
    village: row.village,
    parish: row.parish,
    subcounty: row.subcounty,
    farmerRole: row.farmer_role || 'unknown',
    farmSizeAcres: row.farm_size_value === null || row.farm_size_unit !== 'acres' ? null : Number(row.farm_size_value),
    biggestChallenge: row.biggest_challenge,
    locationVerificationStatus: row.location_verification_status || 'legacy',
  };
}

function toRow(userId: string, farm: Farm) {
  return {
    user_id: userId,
    label: farm.label.trim().slice(0, 60) || 'Farm',
    crop: farm.crop.trim().slice(0, 80),
    district_id: farm.district.id,
    district_name: farm.district.name,
    region: farm.district.region,
    latitude: farm.latitude ?? farm.district.latitude,
    longitude: farm.longitude ?? farm.district.longitude,
    location_accuracy_m: farm.locationAccuracyM ?? null,
    location_source: farm.locationSource ?? 'legacy_district',
    district_unit_id: farm.districtUnitId ?? null,
    subcounty_unit_id: farm.subcountyUnitId ?? null,
    parish_unit_id: farm.parishUnitId ?? null,
    village_unit_id: farm.villageUnitId ?? null,
    location_captured_at: farm.locationCapturedAt ?? null,
    location_label: farm.locationLabel ?? null,
    village: farm.village ?? null,
    parish: farm.parish ?? null,
    subcounty: farm.subcounty ?? null,
    farmer_role: farm.farmerRole ?? 'unknown',
    farm_size_value: farm.farmSizeAcres ?? null,
    farm_size_unit: farm.farmSizeAcres == null ? null : 'acres',
    biggest_challenge: farm.biggestChallenge ?? null,
    location_verification_status: farm.locationVerificationStatus ?? 'legacy',
  };
}

export async function fetchFarms(userId: string): Promise<Farm[]> {
  const [farmResult, locationResult] = await Promise.all([
    supabase
      .from('farms')
      .select('id,label,crop,district_id,district_name,region,latitude,longitude,location_accuracy_m,location_source,location_captured_at,location_label,village,parish,subcounty,district_unit_id,subcounty_unit_id,parish_unit_id,village_unit_id,farmer_role,farm_size_value,farm_size_unit,biggest_challenge,location_verification_status')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
    supabase
      .from('farm_locations')
      .select('farm_id,district_id,district_name,region,latitude,longitude,location_accuracy_m,location_source,location_captured_at,location_label,village,parish,subcounty,district_unit_id,subcounty_unit_id,parish_unit_id,village_unit_id,verification_status')
      .eq('user_id', userId),
  ]);
  if (farmResult.error) throw farmResult.error;
  if (locationResult.error) throw locationResult.error;

  const locations = new Map(
    ((locationResult.data ?? []) as FarmLocationRow[]).map((location) => [location.farm_id, location]),
  );
  return (farmResult.data ?? []).map((row) => {
    const legacy = row as FarmRow;
    const location = locations.get(legacy.id);
    if (!location) return fromRow(legacy);
    return fromRow({
      ...legacy,
      district_id: location.district_id,
      district_name: location.district_name,
      region: location.region,
      latitude: location.latitude,
      longitude: location.longitude,
      location_accuracy_m: location.location_accuracy_m,
      location_source: location.location_source,
      location_captured_at: location.location_captured_at,
      location_label: location.location_label,
      village: location.village,
      parish: location.parish,
      subcounty: location.subcounty,
      district_unit_id: location.district_unit_id,
      subcounty_unit_id: location.subcounty_unit_id,
      parish_unit_id: location.parish_unit_id,
      village_unit_id: location.village_unit_id,
      location_verification_status: location.verification_status,
    } as FarmRow);
  });
}

export async function insertFarm(userId: string, farm: Farm): Promise<Farm> {
  const { data, error } = await supabase
    .from('farms')
    .insert(toRow(userId, farm))
    .select('id,label,crop,district_id,district_name,region,latitude,longitude,location_accuracy_m,location_source,location_captured_at,location_label,village,parish,subcounty,district_unit_id,subcounty_unit_id,parish_unit_id,village_unit_id,farmer_role,farm_size_value,farm_size_unit,biggest_challenge,location_verification_status')
    .single();
  if (error) throw error;
  return fromRow(data as FarmRow);
}

export async function updateFarm(userId: string, farm: Farm): Promise<Farm> {
  const { data, error } = await supabase
    .from('farms')
    .update(toRow(userId, farm))
    .eq('id', farm.id)
    .eq('user_id', userId)
    .select('id,label,crop,district_id,district_name,region,latitude,longitude,location_accuracy_m,location_source,location_captured_at,location_label,village,parish,subcounty,district_unit_id,subcounty_unit_id,parish_unit_id,village_unit_id,farmer_role,farm_size_value,farm_size_unit,biggest_challenge,location_verification_status')
    .single();
  if (error) throw error;
  return fromRow(data as FarmRow);
}

export function loadLegacyFarms(userId: string): Farm[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(legacyStorageKey(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): Farm[] => {
      if (!item || typeof item !== 'object') return [];
      const legacy = item as Partial<Farm>;
      const districtId = legacy.district?.id;
      const district = DISTRICTS.find((candidate) => candidate.id === districtId);
      if (!district || typeof legacy.crop !== 'string' || !legacy.crop.trim()) return [];
      return [{
        id: temporaryFarmId(),
        label: typeof legacy.label === 'string' ? legacy.label : 'Farm',
        crop: legacy.crop.trim().slice(0, 80),
        district,
      }];
    });
  } catch {
    return [];
  }
}

export async function importLegacyFarms(userId: string): Promise<number> {
  const legacyFarms = loadLegacyFarms(userId);
  if (legacyFarms.length === 0) return 0;
  const rows = legacyFarms.map((farm) => toRow(userId, farm));
  const { error } = await supabase.from('farms').insert(rows);
  if (error) throw error;
  try {
    localStorage.removeItem(legacyStorageKey(userId));
  } catch {
    // Keep the cloud copy even if browser storage cannot be cleared.
  }
  return legacyFarms.length;
}

export function createFarm(district: District, crop: string, existingCount: number): Farm {
  return {
    id: crypto.randomUUID(),
    label: `Farm ${existingCount + 1}`,
    district,
    crop,
  };
}

export async function saveFarmAssets(
  userId: string,
  farmId: string,
  crops: string[],
  livestock: FarmLivestockInput[],
  plotId?: string | null,
): Promise<void> {
  // GPS recapture must preserve existing farm assets without inserting duplicates.
  const [existingCropsResult, existingLivestockResult] = await Promise.all([
    supabase.from('farm_crops').select('crop_name').eq('farm_id', farmId).eq('user_id', userId).eq('is_active', true),
    supabase.from('farm_livestock').select('species').eq('farm_id', farmId).eq('user_id', userId).eq('is_active', true),
  ]);
  if (existingCropsResult.error) throw existingCropsResult.error;
  if (existingLivestockResult.error) throw existingLivestockResult.error;

  const existingCrops = new Set((existingCropsResult.data ?? []).map(row => row.crop_name.toLowerCase()));
  const existingLivestock = new Set((existingLivestockResult.data ?? []).map(row => row.species.toLowerCase()));

  const newCrops = crops.filter(cropName => !existingCrops.has(cropName.toLowerCase()));
  const newLivestock = livestock.filter(item => !existingLivestock.has(item.species.toLowerCase()));

  if (newCrops.length > 0) {
    const { error } = await supabase.from('farm_crops').insert(newCrops.map(cropName => ({
      user_id: userId, farm_id: farmId, plot_id: plotId ?? null, crop_name: cropName,
    })));
    if (error) throw error;
    for (const cropName of newCrops) {
      await recordFarmEvent({
        userId, farmId, eventType: 'crop_update', source: 'farmer',
        payload: { action: 'crop_registered', crop_name: cropName },
      });
    }
  }
  if (newLivestock.length > 0) {
    const { error } = await supabase.from('farm_livestock').insert(newLivestock.map(item => ({
      user_id: userId, farm_id: farmId, species: item.species, animal_count: item.animalCount,
      age_group: item.ageGroup, cattle_status: item.cattleStatus,
      vaccinated_this_year: item.vaccinatedThisYear, vaccination_details: item.vaccinationDetails,
    })));
    if (error) throw error;
    for (const item of newLivestock) {
      await recordFarmEvent({
        userId, farmId, eventType: 'livestock_update', source: 'farmer',
        payload: { action: 'livestock_registered', species: item.species, animal_count: item.animalCount },
      });
    }
  }
}

export async function saveFarmQuestionnaire(
  userId: string,
  farmId: string,
  answers: FarmQuestionnaireInput,
): Promise<void> {
  const { error } = await supabase.from('farms').update({
    years_farmed_land: answers.yearsFarmedLand || null,
    previous_season_crops: answers.previousSeasonCrops,
    season_before_previous_crops: answers.seasonBeforePreviousCrops,
    water_pools_after_rain: answers.waterPoolsAfterRain,
    water_access: answers.waterAccess || null,
    biggest_challenge: answers.biggestChallenge || null,
  }).eq('id', farmId).eq('user_id', userId);
  if (error) throw error;
}

export async function saveFarmCropDetails(
  userId: string,
  farmId: string,
  plotId: string | null,
  details: FarmCropDetailsInput[],
): Promise<void> {
  for (const item of details) {
    let cropUpdate = supabase.from('farm_crops').update({
      variety: item.variety,
      ...(item.cropId ? { crop_id: item.cropId, catalogue_link_status: 'linked' } : {}),
      ...(item.varietyId ? { variety_id: item.varietyId, catalogue_link_status: 'linked' } : {}),
      planting_date: item.plantingDate,
      area_share_percent: item.areaSharePercent,
      input_source: item.inputSource,
      fertiliser_manure_applied: item.fertiliserManureApplied,
      growth_stage: item.growthStage ?? null,
    }).eq('user_id', userId).eq('farm_id', farmId).eq('crop_name', item.cropName).eq('is_active', true);
    cropUpdate = plotId
      ? cropUpdate.eq('plot_id', plotId)
      : cropUpdate.is('plot_id', null);
    const { error } = await cropUpdate;
    if (error) throw error;
    await recordFarmEvent({
      userId, farmId, eventType: 'crop_update', source: 'farmer',
      payload: {
        action: 'crop_details_updated',
        crop_name: item.cropName,
        variety: item.variety,
        planting_date: item.plantingDate,
        area_share_percent: item.areaSharePercent,
        input_source: item.inputSource,
        fertiliser_manure_applied: item.fertiliserManureApplied,
        growth_stage: item.growthStage ?? null,
      },
    });
  }
}

export async function getMainFarmPlotId(userId: string, farmId: string): Promise<string> {
  const { data, error } = await supabase.from('farm_plots')
    .select('id')
    .eq('farm_id', farmId)
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data?.id) return data.id;

  const { data: farm, error: farmError } = await supabase.from('farms')
    .select('latitude,longitude')
    .eq('id', farmId)
    .eq('user_id', userId)
    .single();
  if (farmError) throw farmError;
  const { data: created, error: createError } = await supabase.from('farm_plots')
    .insert({
      farm_id: farmId, user_id: userId, label: 'Main plot',
      boundary_status: 'needs_boundary', mapping_method: 'point',
      centroid_latitude: farm.latitude, centroid_longitude: farm.longitude,
    })
    .select('id')
    .single();
  if (createError) throw createError;
  return created.id;
}

export async function saveFarmPlotBoundary(
  userId: string,
  farmId: string,
  boundary: FarmPlotBoundary,
): Promise<string> {
  if (boundary.coordinates.length < 4 ||
      boundary.coordinates[0][0] !== boundary.coordinates[boundary.coordinates.length - 1][0] ||
      boundary.coordinates[0][1] !== boundary.coordinates[boundary.coordinates.length - 1][1]) {
    throw new Error('The farm boundary is incomplete. Walk around the plot and finish at the starting point.');
  }
  const plotId = await getMainFarmPlotId(userId, farmId);
  const { error } = await supabase.from('farm_plots').update({
    boundary_geojson: { type: 'Polygon', coordinates: [boundary.coordinates] },
    boundary_status: 'mapped',
    mapping_method: boundary.mappingMethod,
    centroid_latitude: boundary.centroidLatitude,
    centroid_longitude: boundary.centroidLongitude,
    centroid_source: 'gps_walk',
    centroid_accuracy_m: null,
    area_acres: boundary.areaAcres,
    area_hectares: boundary.areaHectares,
    updated_at: new Date().toISOString(),
  }).eq('id', plotId).eq('farm_id', farmId).eq('user_id', userId);
  if (error) throw error;
  return plotId;
}

export async function deleteFarm(userId: string, farmId: string): Promise<void> {
  const { error } = await supabase
    .from('farms')
    .delete()
    .eq('id', farmId)
    .eq('user_id', userId);
  if (error) throw error;
}



/**
 * Reconcile the farm's active crop registrations with the complete selection
 * made in the farm editor. Existing records are reactivated where possible,
 * and crops removed from the selection are marked inactive rather than deleted.
 */
export async function syncFarmCrops(
  userId: string,
  farmId: string,
  selectedCrops: string[],
  plotId?: string | null,
): Promise<void> {
  const desired = new Map<string, string>();
  for (const name of selectedCrops) {
    const trimmed = name.trim();
    if (trimmed) desired.set(trimmed.toLowerCase(), trimmed);
  }
  if (desired.size === 0) throw new Error('Select at least one crop grown on this farm.');

  const { data: existing, error: lookupError } = await supabase
    .from('farm_crops')
    .select('id,crop_name,is_active')
    .eq('farm_id', farmId)
    .eq('user_id', userId);
  if (lookupError) throw lookupError;

  const existingByName = new Map((existing ?? []).map(row => [row.crop_name.trim().toLowerCase(), row]));
  for (const row of existing ?? []) {
    const shouldBeActive = desired.has(row.crop_name.trim().toLowerCase());
    if (row.is_active !== shouldBeActive) {
      const { error } = await supabase
        .from('farm_crops')
        .update({ is_active: shouldBeActive })
        .eq('id', row.id)
        .eq('farm_id', farmId)
        .eq('user_id', userId);
      if (error) throw error;
    }
  }

  const missing = [...desired.entries()]
    .filter(([key]) => !existingByName.has(key))
    .map(([, crop_name]) => ({ user_id: userId, farm_id: farmId, plot_id: null, crop_name, is_active: true }));
  if (missing.length > 0) {
    const { error } = await supabase.from('farm_crops').insert(missing);
    if (error) throw error;
  }
}


/**
 * Reconcile the complete livestock selection from the farm editor.
 * Keep historical rows by marking removed species inactive; update counts
 * and reactivate previously registered species when selected again.
 */
export async function syncPrimaryFarmCrop(
  userId: string,
  farmId: string,
  previousCrop: string,
  nextCrop: string,
): Promise<void> {
  const oldName = previousCrop.trim();
  const newName = nextCrop.trim();
  if (!newName || oldName.toLowerCase() === newName.toLowerCase()) return;
  const plotId = await getMainFarmPlotId(userId, farmId);

  if (oldName) {
    const { error } = await supabase.from('farm_crops').update({ is_active: false })
      .eq('farm_id', farmId).eq('user_id', userId).eq('plot_id', plotId)
      .eq('crop_name', oldName).eq('is_active', true);
    if (error) throw error;
  }

  const { data: existing, error: lookupError } = await supabase.from('farm_crops')
    .select('id,is_active').eq('farm_id', farmId).eq('user_id', userId)
    .eq('plot_id', plotId).ilike('crop_name', newName).limit(1).maybeSingle();
  if (lookupError) throw lookupError;

  if (existing) {
    if (!existing.is_active) {
      const { error } = await supabase.from('farm_crops').update({ is_active: true })
        .eq('id', existing.id).eq('farm_id', farmId).eq('user_id', userId).eq('plot_id', plotId);
      if (error) throw error;
    }
  } else {
    const { error } = await supabase.from('farm_crops').insert({
      user_id: userId, farm_id: farmId, plot_id: plotId, crop_name: newName, is_active: true,
    });
    if (error) throw error;
  }
}

export async function syncFarmLivestock(
  userId: string,
  farmId: string,
  selectedLivestock: FarmLivestockInput[],
): Promise<void> {
  const desired = new Map<string, FarmLivestockInput>();
  for (const item of selectedLivestock) {
    const species = item.species.trim();
    if (species) desired.set(species.toLowerCase(), { ...item, species });
  }

  const { data: existing, error: lookupError } = await supabase
    .from('farm_livestock')
     .select('id,species,is_active')
    .eq('farm_id', farmId)
    .eq('user_id', userId);
  if (lookupError) throw lookupError;

  const existingBySpecies = new Map((existing ?? []).map(row => [row.species.trim().toLowerCase(), row]));
  for (const row of existing ?? []) {
    const selected = desired.get(row.species.trim().toLowerCase());
    const shouldBeActive = Boolean(selected);
    if (row.is_active !== shouldBeActive) {
      const { error } = await supabase.from('farm_livestock')
        .update({ is_active: shouldBeActive })
        .eq('id', row.id).eq('farm_id', farmId).eq('user_id', userId);
      if (error) throw error;
    }
    if (selected) {
      const { error } = await supabase.from('farm_livestock')
        .update({
          animal_count: selected.animalCount,
          age_group: selected.ageGroup,
          cattle_status: selected.cattleStatus,
          vaccinated_this_year: selected.vaccinatedThisYear,
          vaccination_details: selected.vaccinationDetails,
        })
        .eq('id', row.id).eq('farm_id', farmId).eq('user_id', userId);
      if (error) throw error;
    }
  }

  const missing = [...desired.entries()]
    .filter(([key]) => !existingBySpecies.has(key))
    .map(([, item]) => ({
      user_id: userId, farm_id: farmId, species: item.species,
      animal_count: item.animalCount, age_group: item.ageGroup,
      cattle_status: item.cattleStatus, vaccinated_this_year: item.vaccinatedThisYear,
      vaccination_details: item.vaccinationDetails, is_active: true,
    }));
  if (missing.length) {
    const { error } = await supabase.from('farm_livestock').insert(missing);
    if (error) throw error;
  }
}
