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
  coveragePercent: number;
  sampleCount: number;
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
  const match = itemId.match(/_T(\\d{2}[A-Z]{3})_/i);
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
 * Combine same-date tile summaries into one administrative-area observation.
 * Each tile's TiTiler valid_percent is its share of the requested polygon
 * represented by valid raster pixels. Summing distinct MGRS tiles estimates
 * total polygon coverage; values are capped at 100. Low-coverage dates are
 * rejected instead of being presented as whole-area observations.
 */
export function aggregateSatelliteTileStatistics(
  tiles: SatelliteTileStatistic[],
  minimumCoveragePercent = 60,
): AggregatedSatelliteStatistic | null {
  const byTile = new Map<string, SatelliteTileStatistic>();
  for (const tile of tiles) {
    if (!tile.itemId || !tile.tileId || !/^\\d{4}-\\d{2}-\\d{2}$/.test(tile.date) ||
        !Number.isFinite(tile.cloudPercent) || tile.cloudPercent < 0 || tile.cloudPercent > 20 ||
        !Number.isFinite(tile.mean) || tile.mean < -1 || tile.mean > 1 ||
        !Number.isFinite(tile.coveragePercent) || tile.coveragePercent <= 0 || tile.coveragePercent > 100 ||
        !Number.isFinite(tile.sampleCount) || tile.sampleCount < 10) continue;
    const existing = byTile.get(tile.tileId);
    if (!existing || tile.cloudPercent < existing.cloudPercent) byTile.set(tile.tileId, tile);
  }

  const selected = [...byTile.values()];
  if (!selected.length) return null;
  const sampleCount = selected.reduce((sum, tile) => sum + tile.sampleCount, 0);
  if (sampleCount < 10) return null;
  const coveragePercent = Math.min(100, selected.reduce((sum, tile) => sum + tile.coveragePercent, 0));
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
    coveragePercent: Number(coveragePercent.toFixed(2)),
    cloudPercent: Number(cloudPercent.toFixed(2)),
    sampleCount: Math.floor(sampleCount),
    tileIds: selected.map(tile => tile.tileId).sort(),
    itemIds: selected.map(tile => tile.itemId).sort(),
  };
}
