import {
  buildHlsAreaTask,
  normalizeAppEearsStatsRow,
  parseAppEearsCsv,
} from "./appeears.ts";

Deno.test("AppEEARS CSV parser handles quoted commas and escaped quotes", () => {
  const rows = parseAppEearsCsv('Date,Mean,Count,Label\r\n2026-11-20,0.62,120,"Rubaare, ""North"""\r\n');
  if (rows.length !== 1) throw new Error("Expected one CSV row.");
  if (rows[0].Label !== 'Rubaare, "North"') throw new Error("Quoted CSV value was not preserved.");
  const stats = normalizeAppEearsStatsRow(rows[0]);
  if (stats.mean !== 0.62 || stats.validPixels !== 120 || stats.date !== "2026-11-20") {
    throw new Error("Statistics fields were not normalized.");
  }
});

Deno.test("HLS area task requests the exact verified layer and polygon", () => {
  const feature = {
    type: "Feature" as const,
    geometry: { type: "Polygon", coordinates: [[[32, 0], [32.1, 0], [32.1, 0.1], [32, 0.1], [32, 0]]] },
    properties: { id: "subcounty:test" },
  };
  const task = buildHlsAreaTask(
    "Omulimi HLS test",
    feature,
    [{ product: "HLSS30_VI.002", layer: "NDVI" }],
    "2026-10-01",
    "2026-11-30",
  );
  if (task.task_type !== "area") throw new Error("Expected an area task.");
  if (task.params.layers[0].layer !== "NDVI") throw new Error("Expected NDVI layer.");
  if (task.params.dates[0].startDate !== "10-01-2026" || task.params.dates[0].endDate !== "11-30-2026") throw new Error("AppEEARS API dates must use MM-DD-YYYY.");
  const expectedGeometry = { ...feature.geometry, coordinates: [feature.geometry.coordinates] };
  if (JSON.stringify(task.params.geo.features[0].geometry) !== JSON.stringify(expectedGeometry)) {
    throw new Error("Expected NASA's required area-polygon coordinate wrapper.");
  }
});

Deno.test("HLS area task rejects invalid date ranges", () => {
  let rejected = false;
  try {
    buildHlsAreaTask("bad", { type: "Feature", geometry: {} }, [{ product: "HLSS30_VI.002", layer: "NDVI" }], "2026-12-01", "2026-11-01");
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Invalid date range should be rejected.");
});


Deno.test("AppEEARS layer-prefixed statistics columns are recognized", () => {
  const rows = parseAppEearsCsv(
    "Date,HLSL30_VI.002_NDVI_mean,HLSL30_VI.002_NDVI_count,HLSL30_VI.002_NDVI_std\n2026-11-20,0.58,1250,0.12\n",
  );
  const stats = normalizeAppEearsStatsRow(rows[0]);
  if (stats.mean !== 0.58 || stats.validPixels !== 1250 || stats.standardDeviation !== 0.12) {
    throw new Error("Layer-prefixed AppEEARS statistics columns were not recognized.");
  }
});

Deno.test("HLS NDVI integer scale factor is normalized to physical values", () => {
  const stats = normalizeAppEearsStatsRow({ Date: "2026-11-20", NDVI_mean: "5800", NDVI_count: "1250" });
  if (stats.mean === null || Math.abs(stats.mean - 0.58) > 1e-9) {
    throw new Error("Expected raw HLS NDVI integer to be scaled by 0.0001.");
  }
});

Deno.test("HLS NDVI fill values are rejected", () => {
  const stats = normalizeAppEearsStatsRow({ Date: "2026-11-20", NDVI_mean: "-9999", NDVI_count: "1250" });
  if (stats.mean !== null) throw new Error("HLS fill value must not be accepted as valid NDVI.");
});
