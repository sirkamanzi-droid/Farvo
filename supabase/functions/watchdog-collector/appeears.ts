const API_ROOT = "https://appeears.earthdatacloud.nasa.gov/api/";

export type AppEEARSProduct = {
  ProductAndVersion?: string;
  Description?: string;
  [key: string]: unknown;
};

export type AppEEARSBundleFile = {
  file_id: string;
  file_name: string;
  [key: string]: unknown;
};

export type AppEEARSLayerStatsRow = Record<string, string>;

function authHeader(token: string) {
  return { Authorization: "Bearer " + token };
}

async function checkedJson<T>(response: Response, label: string): Promise<T> {
  if (!response.ok) {
    const detail = (await response.text()).replace(/[\r\n]+/g, " ").slice(0, 240);
    throw new Error(label + " returned HTTP " + response.status + (detail ? ": " + detail : "."));
  }
  return await response.json() as T;
}

/** Authenticate once per collector invocation; AppEEARS tokens expire after roughly 48 hours. */
export async function appEearsLogin(username: string, password: string): Promise<string> {
  if (!username.trim() || !password) throw new Error("NASA Earthdata credentials are not configured.");
  const encoded = btoa(username.trim() + ":" + password);
  const response = await fetch(API_ROOT + "login", {
    method: "POST",
    headers: {
      Authorization: "Basic " + encoded,
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      Accept: "application/json",
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await checkedJson<{ token?: string }>(response, "NASA AppEEARS login");
  if (!payload.token || typeof payload.token !== "string") {
    throw new Error("NASA AppEEARS login did not return an access token.");
  }
  return payload.token;
}

/** Resolve product versions and exact layer names from NASA's live catalog; never guess layer IDs. */
export async function resolveHlsNdviLayers(token: string): Promise<Array<{ product: string; layer: string }>> {
  const productsResponse = await fetch(API_ROOT + "product", {
    headers: { ...authHeader(token), Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const products = await checkedJson<AppEEARSProduct[]>(productsResponse, "NASA AppEEARS product catalogue");
  // AppEEARS publishes its own ProductAndVersion identifiers. They can
  // differ from the LP DAAC DOI/version label (for example .020 vs .002),
  // so resolve the currently listed HLS-VI product IDs dynamically.
  const candidates = products
    .map(item => item.ProductAndVersion)
    .filter((value): value is string =>
      typeof value === "string" && /^HLS(?:L30|S30)_VI\./i.test(value)
    )
    .sort((a, b) => a.localeCompare(b));
  const layers: Array<{ product: string; layer: string }> = [];
  const discoveredLayerNames: string[] = [];
  if (!candidates.length) {
    throw new Error("NASA AppEEARS catalogue currently lists no HLS L30/S30 vegetation-index products.");
  }
  for (const product of candidates) {
    const response = await fetch(API_ROOT + "product/" + encodeURIComponent(product), {
      headers: { ...authHeader(token), Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    const productLayers = await checkedJson<Record<string, unknown> | Array<Record<string, unknown>>>(response, "NASA AppEEARS layer catalogue for " + product);
    // AppEEARS normally returns an object keyed by layer name. Be tolerant
    // of casing and documented client wrappers while preserving the exact
    // layer key NASA returned for the task request.
    const layerContainer = !Array.isArray(productLayers) && typeof productLayers === "object" &&
      productLayers !== null && "layers" in productLayers
      ? (productLayers as Record<string, unknown>).layers
      : productLayers;
    const layerNames = Array.isArray(layerContainer)
      ? layerContainer.map(item => String(item.layer || item.Layer || item.name || item.Name || ""))
      : typeof layerContainer === "object" && layerContainer !== null
        ? Object.keys(layerContainer)
        : [];
    discoveredLayerNames.push(product + ": " + (layerNames.join(", ") || "no layer keys"));
    const ndviLayer = layerNames.find(name => name.trim().toUpperCase() === "NDVI");
    if (ndviLayer) layers.push({ product, layer: ndviLayer });
  }
  if (!layers.length) {
    throw new Error(
      "NASA AppEEARS HLS NDVI layer discovery failed. Product/layer catalogue: " +
      discoveredLayerNames.join(" | ")
    );
  }
  return layers;
}

export function buildHlsAreaTask(
  taskName: string,
  feature: { type: "Feature"; geometry: unknown; properties?: Record<string, unknown> },
  layers: Array<{ product: string; layer: string }>,
  startDate: string,
  endDate: string,
) {
  if (!layers.length) throw new Error("At least one verified HLS NDVI layer is required.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
    throw new Error("AppEEARS date range is invalid.");
  }
  // AppEEARS area tasks accept standard GeoJSON Polygon coordinates.
  // Do not add an extra wrapper: that turns each [longitude, latitude]
  // position into a nested list and NASA rejects it as a non-numeric point.
  const apiGeometry = feature.geometry;
  return {
    task_type: "area",
    task_name: taskName.slice(0, 80),
    params: {
      dates: [{ startDate: startDate.slice(5, 7) + "-" + startDate.slice(8, 10) + "-" + startDate.slice(0, 4), endDate: endDate.slice(5, 7) + "-" + endDate.slice(8, 10) + "-" + endDate.slice(0, 4) }],
      layers,
      output: { format: { type: "geotiff", filename_date: "calendar" }, projection: "native" },
      geo: {
        type: "FeatureCollection",
        features: [{
          type: "Feature",
          geometry: apiGeometry,
          properties: feature.properties || {},
        }],
      },
    },
  };
}

export async function submitAppEearsTask(token: string, payload: ReturnType<typeof buildHlsAreaTask>): Promise<string> {
  const response = await fetch(API_ROOT + "task", {
    method: "POST",
    headers: {
      ...authHeader(token),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await checkedJson<unknown>(response, "NASA AppEEARS task submission");
  const taskId = Array.isArray(body) ? body[0] : (
    typeof body === "object" && body !== null
      ? ((body as Record<string, unknown>).task_id || (body as Record<string, unknown>).taskId || (body as Record<string, unknown>).id)
      : body
  );
  if (typeof taskId !== "string" || !/^[0-9a-f-]{20,}$/i.test(taskId)) {
    throw new Error("NASA AppEEARS returned an unrecognised task identifier.");
  }
  return taskId;
}

export async function getAppEearsTaskStatus(token: string, taskId: string): Promise<Record<string, unknown>> {
  const response = await fetch(API_ROOT + "task/" + encodeURIComponent(taskId), {
    headers: { ...authHeader(token), Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  return await checkedJson<Record<string, unknown>>(response, "NASA AppEEARS task status");
}

export async function getAppEearsBundle(token: string, taskId: string): Promise<AppEEARSBundleFile[]> {
  const response = await fetch(API_ROOT + "bundle/" + encodeURIComponent(taskId), {
    headers: { ...authHeader(token), Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await checkedJson<{ files?: AppEEARSBundleFile[] }>(response, "NASA AppEEARS task bundle");
  return Array.isArray(payload.files) ? payload.files : [];
}

export async function downloadAppEearsFile(token: string, taskId: string, fileId: string): Promise<string> {
  const response = await fetch(
    API_ROOT + "bundle/" + encodeURIComponent(taskId) + "/" + encodeURIComponent(fileId),
    { headers: authHeader(token), signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok) throw new Error("NASA AppEEARS file download returned HTTP " + response.status + ".");
  const text = await response.text();
  if (text.length > 5_000_000) throw new Error("NASA AppEEARS statistics file exceeded the 5 MB safety limit.");
  return text;
}

/** Parse CSV with quoted commas, escaped quotes, and CRLF support. */
export function parseAppEearsCsv(input: string): AppEEARSLayerStatsRow[] {
  const records: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n") {
      row.push(cell.replace(/\r$/, "")); cell = "";
      if (row.some(value => value.trim())) records.push(row);
      row = [];
    } else cell += char;
  }
  if (cell.length || row.length) { row.push(cell.replace(/\r$/, "")); records.push(row); }
  if (records.length < 2) return [];
  const headers = records[0].map(value => value.trim().replace(/^\uFEFF/, ""));
  return records.slice(1).map(values => Object.fromEntries(
    headers.map((header, index) => [header, (values[index] || "").trim()]),
  ));
}

export function normalizeAppEearsStatsRow(row: AppEEARSLayerStatsRow) {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    normalized[key.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")] = value;
  }
  const numeric = (keys: string[], suffixes: string[] = []) => {
    const candidates = [...keys, ...Object.keys(normalized).filter(key =>
      suffixes.some(suffix => key === suffix || key.endsWith("_" + suffix))
    )];
    for (const key of [...new Set(candidates)]) {
      const raw = normalized[key];
      if (raw === undefined || raw.trim() === "") continue;
      const value = Number(raw);
      if (Number.isFinite(value)) return value;
    }
    return null;
  };
  const date = normalized.date || normalized.observation_date || normalized.calendar_date ||
    normalized.acquisition_date || null;
  // NASA HLS-VI NDVI is int16 with a 0.0001 scale factor. AppEEARS
  // statistics may expose either physical values or the stored integer.
  const rawMean = numeric(["mean", "mean_value", "average"], ["mean", "average"]);
  const mean = rawMean !== null && rawMean <= -9_999
    ? null // HLS-VI fill/no-data sentinel values are not vegetation measurements.
    : rawMean !== null && Math.abs(rawMean) > 1 && Math.abs(rawMean) <= 10_000
      ? rawMean * 0.0001
      : rawMean;
  return {
    date,
    mean,
    standardDeviation: numeric(["std", "stdev", "standard_deviation", "standard_deviation_value"], ["std", "stdev", "standard_deviation"]),
    validPixels: numeric(["count", "pixel_count", "valid_pixels", "valid_pixel_count", "n"], ["count", "pixel_count", "valid_pixel_count"]),
    minimum: numeric(["min", "minimum"], ["min", "minimum"]),
    maximum: numeric(["max", "maximum"], ["max", "maximum"]),
    raw: normalized,
  };
}


/** Download an AppEEARS GeoTIFF as binary data; never decode raster bytes as text. */
export async function downloadAppEearsRaster(token: string, taskId: string, fileId: string): Promise<ArrayBuffer> {
  const response = await fetch(
    API_ROOT + "bundle/" + encodeURIComponent(taskId) + "/" + encodeURIComponent(fileId),
    { headers: authHeader(token), signal: AbortSignal.timeout(60_000) },
  );
  if (!response.ok) throw new Error("NASA AppEEARS raster download returned HTTP " + response.status + ".");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength < 8 || bytes.byteLength > 80_000_000) {
    throw new Error("NASA AppEEARS raster exceeded the permitted 80 MB processing limit.");
  }
  return bytes;
}

export type RasterNdviSummary = {
  count: number;
  mean: number;
  standardDeviation: number;
};

/**
 * Summarize HLS NDVI pixels whose centres fall inside the supplied verified
 * administrative polygon. HLS-VI fill values represent cloud/invalid pixels.
 * GeoTIFF CRS is read from its own GeoKeys; no tile-zone guessing is allowed.
 */
export async function summarizeHlsNdviGeoTiff(
  bytes: ArrayBuffer | string,
  geometry: { type: string; coordinates: unknown },
): Promise<RasterNdviSummary> {
  const [{ fromArrayBuffer, fromUrl }, proj4Module] = await Promise.all([
    import("npm:geotiff@2.1.3"),
    import("npm:proj4@2.12.1"),
  ]);
  const proj4 = proj4Module.default;
  // Proj4js does not bundle the UTM EPSG registry. Define Uganda's
  // WGS84 UTM zones explicitly so the GeoTIFF's declared CRS resolves.
  for (const zone of [35, 36]) {
    proj4.defs("EPSG:" + (32600 + zone), "+proj=utm +zone=" + zone + " +datum=WGS84 +units=m +no_defs +type=crs");
    proj4.defs("EPSG:" + (32700 + zone), "+proj=utm +zone=" + zone + " +south +datum=WGS84 +units=m +no_defs +type=crs");
  }
  const tiff = typeof bytes === "string" ? await fromUrl(bytes) : await fromArrayBuffer(bytes);
  const image = await tiff.getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const origin = image.getOrigin();
  const resolution = image.getResolution();
  const keys = image.getGeoKeys() as Record<string, number | string>;
  const epsg = Number(keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey || 0);
  if (!Number.isInteger(epsg) || epsg <= 0) throw new Error("HLS GeoTIFF does not declare a supported EPSG coordinate system.");
  if (!origin || !resolution || !Number.isFinite(origin[0]) || !Number.isFinite(origin[1]) ||
      !Number.isFinite(resolution[0]) || !Number.isFinite(resolution[1]) || resolution[0] === 0 || resolution[1] === 0) {
    throw new Error("HLS GeoTIFF is missing a valid geotransform.");
  }

  const sourceCrs = "EPSG:4326";
  const targetCrs = "EPSG:" + epsg;
  const polygons = geometry.type === "Polygon"
    ? [geometry.coordinates]
    : geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates)
      ? geometry.coordinates as unknown[]
      : [];
  if (!polygons.length) throw new Error("Administrative geometry must be Polygon or MultiPolygon.");

  const transformed = polygons.map((polygon) => {
    if (!Array.isArray(polygon)) return [];
    return (polygon as unknown[]).map((ring) => {
      if (!Array.isArray(ring)) return [];
      return (ring as unknown[]).map((position) => {
        if (!Array.isArray(position) || position.length < 2) throw new Error("Administrative polygon contains an invalid coordinate.");
        const point = proj4(sourceCrs, targetCrs, [Number(position[0]), Number(position[1])]);
        return [point[0], point[1]] as [number, number];
      });
    });
  }).filter(polygon => polygon.length > 0);
  const allPoints = transformed.flat(2) as [number, number][];
  if (!allPoints.length) throw new Error("Administrative polygon has no usable coordinates.");

  const minMapX = Math.min(...allPoints.map(p => p[0]));
  const maxMapX = Math.max(...allPoints.map(p => p[0]));
  const minMapY = Math.min(...allPoints.map(p => p[1]));
  const maxMapY = Math.max(...allPoints.map(p => p[1]));
  const px = (x: number) => (x - origin[0]) / resolution[0];
  const py = (y: number) => (y - origin[1]) / resolution[1];
  const x0 = Math.max(0, Math.floor(Math.min(px(minMapX), px(maxMapX))));
  const x1 = Math.min(width, Math.ceil(Math.max(px(minMapX), px(maxMapX))));
  const y0 = Math.max(0, Math.floor(Math.min(py(minMapY), py(maxMapY))));
  const y1 = Math.min(height, Math.ceil(Math.max(py(minMapY), py(maxMapY))));
  if (x1 <= x0 || y1 <= y0) return { count: 0, mean: 0, standardDeviation: 0 };

  const raster = await image.readRasters({ window: [x0, y0, x1, y1], interleave: true }) as unknown as ArrayLike<number>;
  const windowWidth = x1 - x0;
  const noData = typeof image.getGDALNoData === "function" ? Number(image.getGDALNoData()) : -9999;
  const insideRing = (x: number, y: number, ring: [number, number][]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      const crosses = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-30) + xi);
      if (crosses) inside = !inside;
    }
    return inside;
  };
  const insidePolygon = (x: number, y: number, polygon: [number, number][][]) => {
    if (!polygon.length || !insideRing(x, y, polygon[0])) return false;
    for (let i = 1; i < polygon.length; i++) if (insideRing(x, y, polygon[i])) return false;
    return true;
  };

  let count = 0, sum = 0, sumSquares = 0;
  for (let row = 0; row < y1 - y0; row++) {
    const mapY = origin[1] + (y0 + row + 0.5) * resolution[1];
    for (let col = 0; col < windowWidth; col++) {
      const mapX = origin[0] + (x0 + col + 0.5) * resolution[0];
      if (!transformed.some(poly => insidePolygon(mapX, mapY, poly as [number, number][][]))) continue;
      const raw = Number(raster[row * windowWidth + col]);
      if (!Number.isFinite(raw) || raw === noData || raw <= -9999 || raw > 10000) continue;
      const value = Math.abs(raw) > 1 ? raw * 0.0001 : raw;
      if (value < -1 || value > 1) continue;
      count++;
      sum += value;
      sumSquares += value * value;
    }
  }
  const mean = count ? sum / count : 0;
  const variance = count ? Math.max(0, sumSquares / count - mean * mean) : 0;
  return { count, mean, standardDeviation: Math.sqrt(variance) };
}
