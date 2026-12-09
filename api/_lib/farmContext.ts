import type { SupabaseClient } from '@supabase/supabase-js';

export type FarmContext = {
  farm: Record<string, any>;
  profile: Record<string, any> | null;
  plots: Record<string, any>[];
  farmEvents: Record<string, any>[];
  crops: Record<string, any>[];
  livestock: Record<string, any>[];
  soilAssessments: Record<string, any>[];
  cropCarePlans: Record<string, any>[];
  satelliteObservations: Record<string, any>[];
  intelligenceItems: Record<string, any>[];
};

export async function loadFarmContext(
  supabase: SupabaseClient,
  userId: string,
  farmId: string,
  soilAssessmentLimit = 5,
  cropCarePlanLimit = 10,
): Promise<FarmContext | null> {
  const { data: farm, error: farmError } = await supabase
    .from('farms')
    .select('id,user_id,label,crop,district_id,district_name,region,latitude,longitude,location_accuracy_m,location_source,location_captured_at,location_label,village,parish,subcounty,district_unit_id,subcounty_unit_id,parish_unit_id,village_unit_id,farmer_role,farm_size_value,farm_size_unit,location_verification_status,years_farmed_land,previous_season_crops,season_before_previous_crops,water_pools_after_rain,water_access,biggest_challenge,selling_habit,last_season_harvest_kg,last_season_income_ugx,previous_farming_service,previous_farming_service_feedback')
    .eq('id', farmId)
    .eq('user_id', userId)
    .maybeSingle();

  if (farmError) throw new Error(`Could not load farm: ${farmError.message}`);
  if (!farm) return null;

  const satelliteUnitIds = [farm.subcounty_unit_id, farm.district_unit_id].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const [profileResult, cropsResult, livestockResult, soilResult, carePlansResult, eventsResult, intelligenceResult, satelliteResult] = await Promise.all([
    supabase.from('profiles').select('full_name,preferred_language,decision_style').eq('id', userId).maybeSingle(),
    supabase.from('farm_crops')
      .select('id,plot_id,crop_name,variety,planting_date,planting_date_type,growth_stage,area_value,area_unit,area_share_percent,input_source,fertiliser_manure_applied,notes,is_active,created_at,updated_at')
      .eq('user_id', userId).eq('farm_id', farmId).eq('is_active', true)
      .order('created_at', { ascending: true }),
    supabase.from('farm_livestock')
      .select('id,species,breed,animal_count,production_purpose,age_group,cattle_status,vaccinated_this_year,vaccination_details,notes,is_active,created_at,updated_at')
      .eq('user_id', userId).eq('farm_id', farmId).eq('is_active', true)
      .order('created_at', { ascending: true }),
    supabase.from('soil_assessments')
      .select('id,plot_id,crop,mode,measured_ph,texture,drainage,findings,created_at,location_label,latitude,longitude,weather_snapshot,ai_report')
      .eq('user_id', userId).eq('farm_id', farmId)
      .order('created_at', { ascending: false }).limit(soilAssessmentLimit),
    supabase.from('crop_care_plans')
      .select('id,plot_id,crop_name,issue_name,diagnosis_status,status,care_plan,source_scan,started_at,next_review_at,created_at,updated_at')
      .eq('user_id', userId).eq('farm_id', farmId)
      .order('created_at', { ascending: false }).limit(cropCarePlanLimit),
    supabase.from('farm_events')
      .select('id,event_type,source,occurred_at,payload,related_event_id,source_record_type,source_record_id')
      .eq('user_id', userId).eq('farm_id', farmId)
      .order('occurred_at', { ascending: false }).limit(100),
    supabase.from('agri_intelligence_items')
      .select('id,source_name,title,summary,canonical_url,category,geography_scope,country_code,region,district,affected_crops,affected_livestock,published_at,expires_at,confidence,evidence_type,metadata')
      .eq('is_published', true).eq('verification_status', 'verified')
      .gt('expires_at', new Date().toISOString())
      .or('country_code.eq.UG,country_code.is.null')
      .order('published_at', { ascending: false, nullsFirst: false }).limit(60),
    supabase.from('administrative_satellite_observations')
      .select('admin_unit_id,admin_unit_name,observation_date,index_name,mean_value,valid_pixel_percent,cloud_percent,sample_count,spatial_scope,spatial_resolution_m,source,period_start,period_end')
      .in('admin_unit_id', satelliteUnitIds.length ? satelliteUnitIds : ['__no_verified_unit__'])
      .order('observation_date', { ascending: false }).limit(24),
  ]);

  const failed = [
    profileResult.error && `profile: ${profileResult.error.message}`,
    cropsResult.error && `crops: ${cropsResult.error.message}`,
    livestockResult.error && `livestock: ${livestockResult.error.message}`,
    soilResult.error && `soil assessments: ${soilResult.error.message}`,
    carePlansResult.error && `crop-care plans: ${carePlansResult.error.message}`,
    eventsResult.error && `farm events: ${eventsResult.error.message}`,
  ].filter(Boolean);

  if (failed.length) throw new Error(`Could not load complete farm context (${failed.join('; ')}).`);

  const normalise = (value: unknown) => typeof value === 'string'
    ? value.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ')
    : '';
  const supportedCropKeys = new Set(['beans', 'maize', 'coffee', 'banana', 'tomato', 'potato']);
  const cropKey = (value: unknown) => {
    const key = normalise(value)
      .replace(/banana matooke/g, 'banana')
      .replace(/matooke/g, 'banana')
      .replace(/irish potatoes?/g, 'potato');
    return supportedCropKeys.has(key) ? key : '';
  };
  const livestockKey = (value: unknown) => {
    const key = normalise(value);
    if (key === 'chicken' || key === 'chickens') return 'poultry';
    if (key === 'cow' || key === 'cows' || key === 'beef cattle' || key === 'dairy cattle') return 'cattle';
    return key;
  };
  const farmCropNames = (cropsResult.data?.length ? cropsResult.data.map(row => cropKey(row.crop_name)) : [cropKey(farm.crop)]).filter(Boolean);
  const farmLivestockNames = (livestockResult.data || []).map(row => livestockKey(row.species));
  const localNames = [farm.village, farm.parish, farm.subcounty].map(normalise).filter(Boolean);
  if (intelligenceResult.error) console.warn('Could not load optional farm-matched agricultural intelligence:', intelligenceResult.error.message);
  if (satelliteResult.error) console.warn('Could not load optional satellite observations:', satelliteResult.error.message);
  const intelligenceItems = (intelligenceResult.data || []).filter(item => {
    const scope = item.geography_scope;
    if (scope === 'region' && normalise(farm.region) !== normalise(item.region)) return false;
    if (scope === 'district' && normalise(farm.district_name) !== normalise(item.district)) return false;
    if (scope === 'local') {
      if (item.district && normalise(farm.district_name) !== normalise(item.district)) return false;
      const area = normalise(item.metadata?.local_area);
      if (!area || !localNames.includes(area)) return false;
    }
    const rawTaggedCrops = Array.isArray(item.affected_crops) ? item.affected_crops : [];
    const taggedCrops = rawTaggedCrops.map(cropKey).filter(Boolean);
    const taggedLivestock = Array.isArray(item.affected_livestock) ? item.affected_livestock.map(livestockKey).filter(Boolean) : [];
    if (rawTaggedCrops.length || taggedLivestock.length) {
      const cropMatch = taggedCrops.some(tag => farmCropNames.some(name => name === tag || name.includes(tag) || tag.includes(name)));
      const livestockMatch = taggedLivestock.some(tag => farmLivestockNames.some(name => name === tag || name.includes(tag) || tag.includes(name)));
      if (!cropMatch && !livestockMatch) return false;
    }
    return true;
  }).slice(0, 12);

  return {
    farm,
    profile: profileResult.data || null,
    // Plot mapping was removed from V1. Crop and farm intelligence is farm-scoped.
    plots: [],
    farmEvents: eventsResult.data || [],
    crops: cropsResult.data || [],
    livestock: livestockResult.data || [],
    soilAssessments: soilResult.data || [],
    cropCarePlans: carePlansResult.data || [],
    satelliteObservations: satelliteResult.data || [],
    intelligenceItems,
  };
}
