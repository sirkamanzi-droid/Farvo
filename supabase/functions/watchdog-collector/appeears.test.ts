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
  if (task.params.geo.features[0].geometry !== feature.geometry) throw new Error("Expected the supplied polygon.");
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
