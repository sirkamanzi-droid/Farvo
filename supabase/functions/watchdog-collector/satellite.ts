export type SatelliteSceneCandidate = {
  id: string;
  date: string;
  cloud: number;
  tileId: string;
};

export type SatelliteSceneGroup = {
  date: string;
  scenes: SatelliteSceneCandidate[];
};

export type SatelliteTileStatistic = {
  itemId: string;
  tileId: string;
  date: string;
  cloudPercent: number;
  mean: number;
  standardDeviation: number | null;
  sampleCount: number;
  providerReportedValidPercent: number | null;
};

export type AggregatedSatelliteStatistic = {
  date: string;
  mean: number;
  standardDeviation: number | null;
  coveragePercent: number;
  cloudPercent: number;
  sampleCount: number;
  tileIds: string[];
  itemIds: string[];
};

/** Extract the Sentinel-2 MGRS tile code from a Planetary Computer item id. */
export function extractSatelliteTileId(itemId: string): string {
  const match = itemId.match(/_T(\d{2}[A-Z]{3})_/i);
  return match ? match[1].toUpperCase() : itemId;
}

/**
 * Keep one lowest-cloud item per MGRS tile and date, then sample dates at
 * least minDays apart. A sub-county can cross tile boundaries, so a date
 * group intentionally retains every intersecting tile (up to maxTilesPerDate).
 */
export function selectSatelliteSceneGroups(
  candidates: SatelliteSceneCandidate[],
  maxDates = 8,
  minDays = 12,
  maxTilesPerDate = 6,
): SatelliteSceneGroup[] {
  const byDate = new Map<string, Map<string, SatelliteSceneCandidate>>();
  for (const candidate of [...candidates].sort((a, b) =>
    b.date.localeCompare(a.date) || a.cloud - b.cloud
  )) {
    if (!candidate.id || !candidate.date || !candidate.tileId ||
        !Number.isFinite(candidate.cloud) || candidate.cloud < 0 || candidate.cloud > 20) continue;
    const tiles = byDate.get(candidate.date) || new Map<string, SatelliteSceneCandidate>();
    const existing = tiles.get(candidate.tileId);
    if (!existing || candidate.cloud < existing.cloud) tiles.set(candidate.tileId, candidate);
    byDate.set(candidate.date, tiles);
  }

  const selected: SatelliteSceneGroup[] = [];
  for (const [date, tiles] of [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
    const dateTime = Date.parse(date + "T00:00:00Z");
    if (!Number.isFinite(dateTime)) continue;
    if (selected.some(group =>
      Math.abs(dateTime - Date.parse(group.date + "T00:00:00Z")) < minDays * 86_400_000
    )) continue;
    const scenes = [...tiles.values()]
      .sort((a, b) => a.cloud - b.cloud || a.tileId.localeCompare(b.tileId))
      .slice(0, maxTilesPerDate);
    if (!scenes.length) continue;
    selected.push({ date, scenes });
    if (selected.length >= maxDates) break;
  }
  return selected;
}

/**
 * Estimate the number of output pixels expected inside an administrative
 * polygon. Planetary Computer's valid_percent is the polygon fill ratio of
 * the rectangular output window, not the percentage of the polygon covered.
 * We therefore estimate polygon pixels from the authoritative area and the
 * max_size output pixel scale, then compare valid_pixels against that count.
 */
export function estimateAdministrativePixelCount(
  geometry: unknown,
  areaKm2: number,
  maxSize = 1024,
): number | null {
  if (!Number.isFinite(areaKm2) || areaKm2 <= 0 ||
      !Number.isFinite(maxSize) || maxSize < 64) return null;

  const positions: Array<[number, number]> = [];
  const visit = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
      const lon = value[0], lat = value[1];
      if (Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90) {
        positions.push([lon, lat]);
      }
      return;
    }
    for (const child of value) visit(child);
  };
  const coordinateRoot = typeof geometry === "object" && geometry !== null && "coordinates" in geometry
    ? (geometry as { coordinates: unknown }).coordinates
    : geometry;
  visit(coordinateRoot);
  if (positions.length < 4) return null;

  const longitudes = positions.map(position => position[0]);
  const latitudes = positions.map(position => position[1]);
  const minLon = Math.min(...longitudes), maxLon = Math.max(...longitudes);
  const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
  const averageLatitude = latitudes.reduce((sum, value) => sum + value, 0) / latitudes.length;
  const widthMeters = (maxLon - minLon) * 111_320 * Math.cos(averageLatitude * Math.PI / 180);
  const heightMeters = (maxLat - minLat) * 110_574;
  const pixelSizeMeters = Math.max(widthMeters, heightMeters) / maxSize;
  if (!Number.isFinite(pixelSizeMeters) || pixelSizeMeters <= 0) return null;

  const expectedPixels = areaKm2 * 1_000_000 / (pixelSizeMeters * pixelSizeMeters);
  if (!Number.isFinite(expectedPixels) || expectedPixels < 10) return null;
  return Math.round(expectedPixels);
}

/**
 * Combine same-date tile summaries using sample-count weights. Coverage is
 * valid pixels divided by the estimated number of pixels in the polygon;
 * provider valid_percent is retained only as diagnostic metadata because it
 * measures polygon fill inside the rectangular output window.
 */
export function aggregateSatelliteTileStatistics(
  tiles: SatelliteTileStatistic[],
  expectedPolygonPixels: number,
  minimumCoveragePercent = 60,
): AggregatedSatelliteStatistic | null {
  if (!Number.isFinite(expectedPolygonPixels) || expectedPolygonPixels < 10) return null;
  const byTile = new Map<string, SatelliteTileStatistic>();
  for (const tile of tiles) {
    if (!tile.itemId || !tile.tileId || !/^\d{4}-\d{2}-\d{2}$/.test(tile.date) ||
        !Number.isFinite(tile.cloudPercent) || tile.cloudPercent < 0 || tile.cloudPercent > 20 ||
        !Number.isFinite(tile.mean) || tile.mean < -1 || tile.mean > 1 ||
        !Number.isFinite(tile.sampleCount) || tile.sampleCount < 10) continue;
    const existing = byTile.get(tile.tileId);
    if (!existing || tile.cloudPercent < existing.cloudPercent) byTile.set(tile.tileId, tile);
  }

  const selected = [...byTile.values()];
  if (!selected.length) return null;
  const sampleCount = selected.reduce((sum, tile) => sum + tile.sampleCount, 0);
  if (sampleCount < 10) return null;
  const coveragePercent = Math.min(100, sampleCount / expectedPolygonPixels * 100);
  if (coveragePercent < minimumCoveragePercent) return null;

  const mean = selected.reduce((sum, tile) => sum + tile.mean * tile.sampleCount, 0) / sampleCount;
  const standardDeviation = selected.every(tile =>
    tile.standardDeviation !== null && Number.isFinite(tile.standardDeviation) && tile.standardDeviation >= 0
  )
    ? Math.sqrt(selected.reduce((sum, tile) => {
      const std = tile.standardDeviation as number;
      return sum + tile.sampleCount * (std * std + (tile.mean - mean) ** 2);
    }, 0) / sampleCount)
    : null;
  const cloudPercent = selected.reduce((sum, tile) =>
    sum + tile.cloudPercent * tile.sampleCount, 0
  ) / sampleCount;

  return {
    date: selected[0].date,
    mean,
    standardDeviation,
    coveragePercent: Number(Math.min(100, coveragePercent).toFixed(2)),
    cloudPercent: Number(cloudPercent.toFixed(2)),
    sampleCount: Math.floor(sampleCount),
    tileIds: selected.map(tile => tile.tileId).sort(),
    itemIds: selected.map(tile => tile.itemId).sort(),
  };
}
