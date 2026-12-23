import { supabase } from '../lib/supabase';

export type CatalogueEntity = {
  id: string;
  canonical_name: string;
  scientific_name: string | null;
  description: string | null;
};

export type CropCatalogueEntry = CatalogueEntity & {
  category: string | null;
};

export type LivestockCatalogueEntry = CatalogueEntity & {
  category: string | null;
};

const COUNTRY_CODE = 'UG';

async function fetchApplicableIds(
  table: 'agri_crop_applicability' | 'agri_variety_applicability' | 'agri_species_applicability' | 'agri_breed_applicability',
  idColumn: 'crop_id' | 'variety_id' | 'species_id' | 'breed_id',
  countryCode: string,
  allowedValues: string[],
): Promise<string[]> {
  const { data, error } = await supabase
    .from(table)
    .select(idColumn)
    .eq('country_code', countryCode)
    .in('applicability', allowedValues);

  if (error) throw error;
  return [...new Set((data ?? []).map((row) => row[idColumn]).filter((id): id is string => Boolean(id)))];
}

/**
 * Published, country-relevant catalogue entries only.
 * Draft, retired, and unreviewed records are never offered to farmers.
 */
export async function fetchPublishedCrops(countryCode = COUNTRY_CODE): Promise<CropCatalogueEntry[]> {
  const ids = await fetchApplicableIds(
    'agri_crop_applicability',
    'crop_id',
    countryCode,
    ['present', 'cultivated'],
  );
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from('agri_crops')
    .select('id,canonical_name,scientific_name,category,description')
    .eq('status', 'published')
    .in('id', ids)
    .order('canonical_name', { ascending: true });

  if (error) throw error;
  return (data ?? []) as CropCatalogueEntry[];
}

export async function fetchPublishedCropVarieties(
  cropId: string,
  countryCode = COUNTRY_CODE,
): Promise<CatalogueEntity[]> {
  if (!cropId) return [];
  const ids = await fetchApplicableIds(
    'agri_variety_applicability',
    'variety_id',
    countryCode,
    ['present', 'cultivated'],
  );
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from('agri_crop_varieties')
    .select('id,canonical_name,scientific_name,description')
    .eq('crop_id', cropId)
    .eq('status', 'published')
    .in('id', ids)
    .order('canonical_name', { ascending: true });

  if (error) throw error;
  return (data ?? []) as CatalogueEntity[];
}

export async function fetchPublishedLivestockSpecies(countryCode = COUNTRY_CODE): Promise<LivestockCatalogueEntry[]> {
  const ids = await fetchApplicableIds(
    'agri_species_applicability',
    'species_id',
    countryCode,
    ['present', 'kept'],
  );
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from('agri_livestock_species')
    .select('id,canonical_name,scientific_name,category,description')
    .eq('status', 'published')
    .in('id', ids)
    .order('canonical_name', { ascending: true });

  if (error) throw error;
  return (data ?? []) as LivestockCatalogueEntry[];
}

export async function fetchPublishedLivestockBreeds(
  speciesId: string,
  countryCode = COUNTRY_CODE,
): Promise<CatalogueEntity[]> {
  if (!speciesId) return [];
  const ids = await fetchApplicableIds(
    'agri_breed_applicability',
    'breed_id',
    countryCode,
    ['present', 'kept'],
  );
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from('agri_livestock_breeds')
    .select('id,canonical_name,scientific_name,description')
    .eq('species_id', speciesId)
    .eq('status', 'published')
    .in('id', ids)
    .order('canonical_name', { ascending: true });

  if (error) throw error;
  return (data ?? []) as CatalogueEntity[];
}
