import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregateSatelliteTileStatistics,
  estimateAdministrativePixelCount,
  extractSatelliteTileId,
  selectSatelliteSceneGroups,
} from "./satellite.ts";

test("estimates polygon pixels from area and the output bounding box", () => {
  const geometry = {
    type: "Polygon",
    coordinates: [[
      [30, 0], [30.01, 0], [30.01, 0.01], [30, 0.01], [30, 0],
    ]],
  };
  const estimate = estimateAdministrativePixelCount(geometry, 1.23, 1024);
  assert.ok(estimate !== null);
  assert.ok(estimate > 100_000);
});

test("extracts the MGRS tile from a Sentinel-2 item id", () => {
  assert.equal(
    extractSatelliteTileId("S2A_MSIL2A_20261129T082501_R078_T36MTE_20261129T132006"),
    "36MTE",
  );
});

test("keeps distinct tiles for one date and the clearest item per tile", () => {
  const groups = selectSatelliteSceneGroups([
    { id: "scene-a", date: "2026-11-29", cloud: 12, tileId: "36MTE" },
    { id: "scene-b-cloudier", date: "2026-11-29", cloud: 18, tileId: "36MTE" },
    { id: "scene-c", date: "2026-11-29", cloud: 14, tileId: "35MRV" },
    { id: "scene-d", date: "2026-11-10", cloud: 9, tileId: "36MTE" },
    { id: "scene-e", date: "2026-11-22", cloud: 5, tileId: "35MRU" },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].date, "2026-11-29");
  assert.deepEqual(groups[0].scenes.map(scene => scene.id).sort(), ["scene-a", "scene-c"]);
  assert.equal(groups[1].date, "2026-11-10");
});

test("can evaluate nearby acquisition dates before applying spacing to accepted data", () => {
  const groups = selectSatelliteSceneGroups([
    { id: "newest-cloudy", date: "2026-11-29", cloud: 10, tileId: "36MTE" },
    { id: "nearby-clear", date: "2026-11-25", cloud: 8, tileId: "35MRV" },
    { id: "older-clear", date: "2026-11-10", cloud: 6, tileId: "35MRU" },
  ], 16, 0, 6);
  assert.deepEqual(groups.map(group => group.date), ["2026-11-29", "2026-11-25", "2026-11-10"]);
});

test("combines tile NDVI using sample-count weights and estimates polygon coverage", () => {
  const result = aggregateSatelliteTileStatistics([
    {
      itemId: "tile-a", tileId: "35MRU", date: "2026-10-23", cloudPercent: 11,
      mean: 0.293956, standardDeviation: 0.109756, sampleCount: 381659, providerReportedValidPercent: 42.26,
    },
    {
      itemId: "tile-b", tileId: "35MRV", date: "2026-10-23", cloudPercent: 16,
      mean: 0.395698, standardDeviation: 0.135182, sampleCount: 503739, providerReportedValidPercent: 54.90,
    },
  ], 900000);
  assert.ok(result);
  const expectedMean = (0.293956 * 381659 + 0.395698 * 503739) / (381659 + 503739);
  assert.ok(Math.abs(result.mean - expectedMean) < 1e-9);
  assert.equal(result.coveragePercent, 98.38);
  assert.equal(result.sampleCount, 885398);
  assert.deepEqual(result.tileIds, ["35MRU", "35MRV"]);
  assert.equal(result.date, "2026-10-23");
});

test("rejects a date group that does not cover at least 60 percent of the polygon", () => {
  const result = aggregateSatelliteTileStatistics([
    {
      itemId: "tile-a", tileId: "36MTE", date: "2026-11-29", cloudPercent: 14,
      mean: 0.418779, standardDeviation: 0.113384, sampleCount: 11950, providerReportedValidPercent: 1.30,
    },
    {
      itemId: "tile-b", tileId: "35MRV", date: "2026-11-29", cloudPercent: 16,
      mean: 0.395698, standardDeviation: 0.135182, sampleCount: 503739, providerReportedValidPercent: 54.90,
    },
  ], 1000000);
  assert.equal(result, null);
});

test("deduplicates overlapping records from the same MGRS tile", () => {
  const result = aggregateSatelliteTileStatistics([
    {
      itemId: "tile-a-cloudier", tileId: "35MRU", date: "2026-10-23", cloudPercent: 18,
      mean: 0.20, standardDeviation: 0.1, sampleCount: 380000, providerReportedValidPercent: null,
    },
    {
      itemId: "tile-a-clearer", tileId: "35MRU", date: "2026-10-23", cloudPercent: 10,
      mean: 0.30, standardDeviation: 0.1, sampleCount: 380000, providerReportedValidPercent: null,
    },
    {
      itemId: "tile-b", tileId: "35MRV", date: "2026-10-23", cloudPercent: 12,
      mean: 0.40, standardDeviation: 0.1, sampleCount: 180000, providerReportedValidPercent: null,
    },
  ], 800000);
  assert.ok(result);
  assert.equal(result.coveragePercent, 70);
  assert.equal(result.sampleCount, 560000);
  assert.deepEqual(result.itemIds, ["tile-a-clearer", "tile-b"]);
});
