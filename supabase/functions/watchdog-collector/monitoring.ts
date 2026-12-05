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
