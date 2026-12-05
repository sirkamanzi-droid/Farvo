export type EonetGeometryLike = {
  date?: string | null;
  type?: string | null;
  coordinates?: unknown;
};

export type GeographicScope = "global" | "region" | "national";

export function coordinatesFrom(
  value: unknown,
  found: Array<[number, number]> = [],
): Array<[number, number]> {
  if (!Array.isArray(value)) return found;
  if (
    value.length >= 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number"
  ) {
    found.push([value[0], value[1]]);
    return found;
  }
  for (const child of value) coordinatesFrom(child, found);
  return found;
}

/**
 * Assigns only a broad monitoring scope. It deliberately does not infer a
 * district or farm impact from a satellite/event coordinate.
 */
export function classifyEonetGeography(geometry: EonetGeometryLike[]): {
  scope: GeographicScope;
  rationale: string;
} | null {
  const latest = geometry.length ? geometry[geometry.length - 1] : null;
  if (!latest) return null;
  const coordinates = coordinatesFrom(latest.coordinates);
  if (!coordinates.length) return null;

  const inUganda = coordinates.some(([longitude, latitude]) =>
    longitude >= 29.5 && longitude <= 35.1 &&
    latitude >= -1.6 && latitude <= 4.3
  );
  if (inUganda) {
    return {
      scope: "national",
      rationale: "Latest event geometry intersects the Uganda screening area; exact district and agricultural impact require review.",
    };
  }

  const inEastAfrica = coordinates.some(([longitude, latitude]) =>
    longitude >= 22 && longitude <= 42 &&
    latitude >= -12 && latitude <= 23
  );
  if (inEastAfrica) {
    return {
      scope: "region",
      rationale: "Latest event geometry intersects the broad East Africa monitoring area; country, district and agricultural impact require review.",
    };
  }

  return {
    scope: "global",
    rationale: "Event is outside the Uganda and East Africa screening areas and is retained as global context only; Ugandan farmer impact must be established separately.",
  };
}

export type EonetObservationSnapshot = {
  observed_at: string | null;
  categories: string[];
  geometry: Array<{ date: string | null; type: string | null; coordinates: unknown }>;
  signature: string;
};

export function createEonetObservationSnapshot(
  geometry: EonetGeometryLike[],
  categories: string[],
): EonetObservationSnapshot {
  const latestGeometry = geometry.slice(-5).map((point) => ({
    date: point.date || null,
    type: point.type || null,
    coordinates: point.coordinates || null,
  }));
  const observedAt = latestGeometry.length
    ? latestGeometry[latestGeometry.length - 1].date
    : null;
  const signature = JSON.stringify({ categories, geometry: latestGeometry });
  return {
    observed_at: observedAt,
    categories,
    geometry: latestGeometry,
    signature,
  };
}

export function mergeEonetObservationMetadata(
  previous: Record<string, unknown> | null | undefined,
  snapshot: EonetObservationSnapshot,
  now: string,
): { metadata: Record<string, unknown>; changed: boolean } {
  const prior = previous || {};
  const history = Array.isArray(prior.observation_history)
    ? prior.observation_history as Array<Record<string, unknown>>
    : [];
  const previousSnapshot = history.length ? history[history.length - 1] : null;
  const changed = Boolean(
    previousSnapshot &&
    typeof previousSnapshot.signature === "string" &&
    previousSnapshot.signature !== snapshot.signature
  );
  const nextHistory = previousSnapshot?.signature === snapshot.signature
    ? history
    : [...history, { ...snapshot, recorded_at: now }].slice(-10);

  return {
    changed,
    metadata: {
      ...prior,
      categories: snapshot.categories,
      geometry: snapshot.geometry,
      observation_history: nextHistory,
      last_seen_at: now,
      ...(changed ? { last_change_detected_at: now } : {}),
    },
  };
}

/**
 * EONET is a broad natural-event catalogue. Keep only hazard categories with
 * plausible agricultural/climate relevance; unrelated categories (for
 * example, individual iceberg tracking) remain outside this collector.
 */
export function isAgricultureRelevantEonetCategory(categories: string[]): boolean {
  return categories.some((category) =>
    /wildfire|severe storm|flood|drought|volcano|landslide|dust|haze|extreme temperature/i.test(category)
  );
}

export type DmsCapAlert = {
  id?: string | number;
  cap_id?: string;
  title?: string;
  severity?: number | string;
  severity_label?: string;
  area_names?: string[];
  valid_from?: string;
  valid_to?: string;
  cap_xml_url?: string;
  html_url?: string;
};

export type NormalisedDmsCapAlert = {
  id: string;
  title: string;
  severity: string | null;
  severityLabel: string | null;
  areaNames: string[];
  validFrom: string | null;
  validTo: string | null;
  capXmlUrl: string | null;
  htmlUrl: string | null;
};

function officialDmsUrl(value: unknown, pathPrefix: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "wids.mwe.go.ug" ||
      !url.pathname.startsWith(pathPrefix)
    ) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function normaliseDmsCapAlert(alert: DmsCapAlert): NormalisedDmsCapAlert | null {
  const id = String(alert.cap_id || alert.id || "").trim();
  const title = typeof alert.title === "string" ? alert.title.trim() : "";
  if (!id || title.length < 5) return null;

  const validFrom = typeof alert.valid_from === "string" && !Number.isNaN(Date.parse(alert.valid_from))
    ? new Date(alert.valid_from).toISOString()
    : null;
  const validTo = typeof alert.valid_to === "string" && !Number.isNaN(Date.parse(alert.valid_to))
    ? new Date(alert.valid_to).toISOString()
    : null;
  const capXmlUrl = officialDmsUrl(alert.cap_xml_url, "/api/v1/cap/");
  const htmlUrl = officialDmsUrl(alert.html_url, "/");
  const areaNames = Array.isArray(alert.area_names)
    ? [...new Set(alert.area_names.filter((value): value is string =>
      typeof value === "string" && value.trim().length > 0
    ).map(value => value.trim().slice(0, 120)))].slice(0, 20)
    : [];

  return {
    id,
    title: title.slice(0, 300),
    severity: alert.severity === undefined || alert.severity === null ? null : String(alert.severity).slice(0, 30),
    severityLabel: typeof alert.severity_label === "string" ? alert.severity_label.slice(0, 60) : null,
    areaNames,
    validFrom,
    validTo,
    capXmlUrl,
    htmlUrl,
  };
}

export function mergeDmsAlertMetadata(
  previous: Record<string, unknown> | null | undefined,
  alert: NormalisedDmsCapAlert,
  now: string,
): { metadata: Record<string, unknown>; changed: boolean } {
  const prior = previous || {};
  const snapshot = {
    title: alert.title,
    severity: alert.severity,
    severity_label: alert.severityLabel,
    area_names: alert.areaNames,
    valid_from: alert.validFrom,
    valid_to: alert.validTo,
  };
  const history = Array.isArray(prior.alert_history)
    ? prior.alert_history as Array<Record<string, unknown>>
    : [];
  const previousSnapshot = history.length ? history[history.length - 1] : null;
  const changed = Boolean(previousSnapshot && JSON.stringify({
    title: previousSnapshot.title,
    severity: previousSnapshot.severity,
    severity_label: previousSnapshot.severity_label,
    area_names: previousSnapshot.area_names,
    valid_from: previousSnapshot.valid_from,
    valid_to: previousSnapshot.valid_to,
  }) !== JSON.stringify(snapshot));
  const nextHistory = previousSnapshot && JSON.stringify({
    title: previousSnapshot.title,
    severity: previousSnapshot.severity,
    severity_label: previousSnapshot.severity_label,
    area_names: previousSnapshot.area_names,
    valid_from: previousSnapshot.valid_from,
    valid_to: previousSnapshot.valid_to,
  }) === JSON.stringify(snapshot)
    ? history
    : [...history, { ...snapshot, recorded_at: now }].slice(-10);

  return {
    changed,
    metadata: {
      ...prior,
      ...snapshot,
      alert_history: nextHistory,
      last_seen_at: now,
      ...(changed ? { last_change_detected_at: now } : {}),
    },
  };
}


export type NormalisedFewsMarketFact = {
  countryCode: string;
  product: string;
  market: string;
  periodDate: string;
  value: number;
  unit: string | null;
  currency: string | null;
  priceType: string | null;
  seriesId: string | null;
  dataSource: string | null;
};

function firstText(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 180);
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

/**
 * Normalises only complete FEWS NET market observations. It does not infer
 * missing markets, products, dates, units or prices from surrounding text.
 */
export function normaliseFewsMarketFact(
  record: Record<string, unknown>,
  requestedCountryCode: string,
): NormalisedFewsMarketFact | null {
  const countryValue = firstText(record, ["country_code", "country_iso", "iso2"]);
  const countryCode = (countryValue || requestedCountryCode).toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) return null;

  const product = firstText(record, ["product", "product_name", "commodity", "market_product", "commodity_name"]);
  const market = firstText(record, ["market", "market_name", "market_name_en", "market_location"]);
  const dateValue = firstText(record, ["period_date", "start_date", "date", "collection_date"]);
  const parsedDate = dateValue ? new Date(dateValue) : null;
  if (!product || !market || !parsedDate || Number.isNaN(parsedDate.getTime())) return null;

  const rawValue = record.value ?? record.price ?? record.price_value;
  const value = typeof rawValue === "number"
    ? rawValue
    : typeof rawValue === "string" && rawValue.trim() ? Number(rawValue) : Number.NaN;
  if (!Number.isFinite(value) || value < 0) return null;

  return {
    countryCode,
    product: product.slice(0, 120),
    market: market.slice(0, 120),
    periodDate: parsedDate.toISOString(),
    value,
    unit: firstText(record, ["unit", "measurement_unit", "unit_name"]) || null,
    currency: firstText(record, ["currency", "currency_code", "currency_name", "currency_iso"]) || null,
    priceType: firstText(record, ["price_type", "pricetype"]) || null,
    seriesId: firstText(record, ["dataseries", "dataseries_id", "series_id"]) || null,
    dataSource: firstText(record, ["datasource", "datasource_name", "source_name", "data_source"]) || null,
  };
}


/**
 * Keeps a short audit trail when a provider revises a market observation.
 * Currency and physical measurement unit remain separate; neither is inferred.
 */
export function mergeFewsMarketFactMetadata(
  previous: Record<string, unknown> | null | undefined,
  fact: NormalisedFewsMarketFact,
  now: string,
  apiUrl: string,
): { metadata: Record<string, unknown>; changed: boolean } {
  const prior = previous || {};
  const history = Array.isArray(prior.price_observation_history)
    ? prior.price_observation_history as Array<Record<string, unknown>>
    : [];
  const observation = {
    value: fact.value,
    currency: fact.currency,
    unit: fact.unit,
    price_type: fact.priceType,
    period_date: fact.periodDate,
  };
  const legacyObservation = typeof prior.reported_value === "number"
    ? {
      value: prior.reported_value,
      currency: prior.reported_currency ?? null,
      unit: prior.reported_unit ?? null,
      price_type: prior.price_type ?? null,
      period_date: prior.period_date ?? fact.periodDate,
    }
    : null;
  const previousObservation = history.length ? history[history.length - 1] : legacyObservation;
  const changed = Boolean(previousObservation && JSON.stringify({
    value: previousObservation.value,
    currency: previousObservation.currency ?? null,
    unit: previousObservation.unit ?? null,
    price_type: previousObservation.price_type ?? null,
    period_date: previousObservation.period_date,
  }) !== JSON.stringify(observation));
  const baselineHistory = history.length ? history : previousObservation ? [{ ...previousObservation, recorded_at: String(prior.last_seen_at || now) }] : [];
  const nextHistory = previousObservation && JSON.stringify({
    value: previousObservation.value,
    currency: previousObservation.currency ?? null,
    unit: previousObservation.unit ?? null,
    price_type: previousObservation.price_type ?? null,
    period_date: previousObservation.period_date,
  }) === JSON.stringify(observation)
    ? baselineHistory
    : [...baselineHistory, { ...observation, recorded_at: now }].slice(-10);

  return {
    changed,
    metadata: {
      ...prior,
      ingestion_method: "fews_net_market_price_api",
      country_code: fact.countryCode,
      product: fact.product,
      market: fact.market,
      period_date: fact.periodDate,
      reported_value: fact.value,
      reported_currency: fact.currency,
      reported_unit: fact.unit,
      price_type: fact.priceType,
      dataseries_id: fact.seriesId,
      original_data_source: fact.dataSource,
      api_query_url: apiUrl,
      attribution: "FEWS NET Data Warehouse; attribution and dataset metadata must accompany any use.",
      data_use_policy_url: "https://help.fews.net/fdp/data-and-information-use-and-attribution-policy",
      original_provider_rights_review_required: true,
      price_unit_currency_context_review_required: !fact.currency,
      requires_human_review_before_publication: true,
      price_observation_history: nextHistory,
      price_change_detected: changed,
      last_seen_at: now,
      ...(changed ? { last_price_change_detected_at: now } : {}),
    },
  };
}
