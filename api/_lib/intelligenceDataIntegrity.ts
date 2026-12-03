export type IntegrityIssue = {
  id: string;
  severity: 'watch' | 'attention';
  recordType: 'farm' | 'crop' | 'soil';
  recordId: string;
  title: string;
  detail: string;
};

type Row = Record<string, unknown>;

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

function validCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

/**
 * Finds contradictory or malformed saved evidence before it is used by
 * agricultural decision-making. Missing evidence is handled separately;
 * this function only reports records that are present but invalid or suspect.
 */
export function assessFarmDataIntegrity(
  farm: Row,
  crops: Row[],
  soils: Row[],
  now = Date.now(),
): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  const add = (
    id: string,
    severity: IntegrityIssue['severity'],
    recordType: IntegrityIssue['recordType'],
    recordId: string,
    title: string,
    detail: string,
  ) => issues.push({ id, severity, recordType, recordId, title, detail });

  const farmId = asText(farm.id) || 'farm';
  const farmSize = farm.farm_size_value;
  if (farmSize !== null && farmSize !== undefined && farmSize !== '') {
    if (typeof farmSize !== 'number' || !Number.isFinite(farmSize) || farmSize < 0) {
      add('farm-size-invalid', 'attention', 'farm', farmId, 'Farm size needs correction',
        'The saved farm size is not a valid non-negative number. Exclude it from calculations until corrected.');
    }
  }

  const cropNames = new Map<string, Row[]>();
  for (const crop of crops) {
    const id = asText(crop.id) || asText(crop.crop_name) || 'crop';
    const name = asText(crop.crop_name);
    if (!name) {
      add(`crop-name-missing-${id}`, 'attention', 'crop', id, 'Crop name is missing',
        'This crop record has no usable crop name and cannot be matched to crop-specific guidance.');
    } else {
      const key = name.toLocaleLowerCase().replace(/\\s+/g, ' ').trim();
      cropNames.set(key, [...(cropNames.get(key) || []), crop]);
    }

    const plantingDate = asText(crop.planting_date);
    if (plantingDate) {
      if (!validCalendarDate(plantingDate)) {
        add(`crop-date-invalid-${id}`, 'attention', 'crop', id, 'Planting date is invalid',
          'The saved planting date is not a valid calendar date. Do not calculate crop age from it.');
      } else if (Date.parse(`${plantingDate}T00:00:00.000Z`) > now) {
        add(`crop-date-future-${id}`, 'watch', 'crop', id, 'Planting date is in the future',
          'Confirm whether this is a planned planting date or an incorrect date before using it as actual crop age.');
      }
    }

    const area = crop.area_value;
    if (area !== null && area !== undefined && area !== '') {
      if (typeof area !== 'number' || !Number.isFinite(area) || area < 0) {
        add(`crop-area-invalid-${id}`, 'attention', 'crop', id, 'Crop area needs correction',
          'The saved crop area is not a valid non-negative number. Exclude it from area totals until corrected.');
      }
    }
    const share = crop.area_share_percent;
    if (share !== null && share !== undefined && share !== '') {
      if (typeof share !== 'number' || !Number.isFinite(share) || share < 0 || share > 100) {
        add(`crop-share-invalid-${id}`, 'attention', 'crop', id, 'Crop area share is outside the valid range',
          'The saved crop area share must be between 0 and 100 percent.');
      }
    }
  }

  for (const [name, records] of cropNames) {
    if (records.length > 1) {
      const ids = records.map(row => asText(row.id)).filter(Boolean).join(', ');
      add(`crop-duplicate-${name.replace(/[^a-z0-9]+/g, '-')}`, 'watch', 'crop', ids || name,
        'Possible duplicate crop records',
        `There are ${records.length} active crop records with the same crop name. Review them before summing crop areas or counting crops.`);
    }
  }

  for (const soil of soils) {
    const id = asText(soil.id) || 'soil-assessment';
    const ph = soil.measured_ph;
    if (ph !== null && ph !== undefined && ph !== '') {
      if (typeof ph !== 'number' || !Number.isFinite(ph) || ph < 0 || ph > 14) {
        add(`soil-ph-invalid-${id}`, 'attention', 'soil', id, 'Soil pH value is outside the valid range',
          'The saved measured pH must be between 0 and 14. Do not use this value for soil recommendations until checked.');
      }
    }
    const createdAt = asText(soil.created_at);
    if (createdAt) {
      if (!validTimestamp(createdAt)) {
        add(`soil-date-invalid-${id}`, 'attention', 'soil', id, 'Soil assessment date is invalid',
          'The saved assessment timestamp cannot be parsed, so its age cannot be established.');
      } else if (Date.parse(createdAt) > now + 5 * 60_000) {
        add(`soil-date-future-${id}`, 'watch', 'soil', id, 'Soil assessment timestamp is in the future',
          'Confirm the device clock or assessment timestamp before using this record to determine evidence freshness.');
      }
    }
  }

  return issues;
}
