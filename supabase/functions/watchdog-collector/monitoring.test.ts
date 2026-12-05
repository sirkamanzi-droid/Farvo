import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyEonetGeography,
  createEonetObservationSnapshot,
  mergeEonetObservationMetadata,
  isAgricultureRelevantEonetCategory,
  normaliseDmsCapAlert,
  mergeDmsAlertMetadata,
  normaliseFewsMarketFact,
  mergeFewsMarketFactMetadata,
} from "./monitoring.ts";

test("classifies an event intersecting Uganda as national, without inventing a district", () => {
  const result = classifyEonetGeography([{
    date: "2026-12-05T08:00:00Z",
    coordinates: [32.58, 0.35],
  }]);
  assert.equal(result?.scope, "national");
  assert.match(result?.rationale || "", /exact district.*require review/i);
});

test("classifies an East African event as regional", () => {
  const result = classifyEonetGeography([{
    date: "2026-12-05T08:00:00Z",
    coordinates: [36.8, -1.3],
  }]);
  assert.equal(result?.scope, "region");
});

test("retains events outside East Africa as global context", () => {
  const result = classifyEonetGeography([{
    date: "2026-12-05T08:00:00Z",
    coordinates: [-120.5, 38.2],
  }]);
  assert.equal(result?.scope, "global");
  assert.match(result?.rationale || "", /Ugandan farmer impact must be established separately/i);
});

test("does not assign a geography when an event has no usable coordinates", () => {
  assert.equal(classifyEonetGeography([{ date: "2026-12-05T08:00:00Z", coordinates: null }]), null);
});

test("stores the first observation and detects a later change without duplicating unchanged snapshots", () => {
  const first = createEonetObservationSnapshot(
    [{ date: "2026-12-05T08:00:00Z", type: "Point", coordinates: [32.5, 0.3] }],
    ["Severe Storms"],
  );
  const initial = mergeEonetObservationMetadata(null, first, "2026-12-05T08:01:00Z");
  assert.equal(initial.changed, false);
  assert.equal((initial.metadata.observation_history as unknown[]).length, 1);

  const unchanged = mergeEonetObservationMetadata(
    initial.metadata,
    first,
    "2026-12-05T09:01:00Z",
  );
  assert.equal(unchanged.changed, false);
  assert.equal((unchanged.metadata.observation_history as unknown[]).length, 1);

  const second = createEonetObservationSnapshot(
    [
      { date: "2026-12-05T08:00:00Z", type: "Point", coordinates: [32.5, 0.3] },
      { date: "2026-12-05T09:00:00Z", type: "Point", coordinates: [32.7, 0.4] },
    ],
    ["Severe Storms"],
  );
  const changed = mergeEonetObservationMetadata(
    initial.metadata,
    second,
    "2026-12-05T09:02:00Z",
  );
  assert.equal(changed.changed, true);
  assert.equal((changed.metadata.observation_history as unknown[]).length, 2);
  assert.equal(changed.metadata.last_change_detected_at, "2026-12-05T09:02:00Z");
});

test("accepts EONET hazards relevant to agriculture and climate monitoring", () => {
  assert.equal(isAgricultureRelevantEonetCategory(["Severe Storms"]), true);
  assert.equal(isAgricultureRelevantEonetCategory(["Wildfires"]), true);
  assert.equal(isAgricultureRelevantEonetCategory(["Floods", "Sea and Lake Ice"]), true);
});

test("rejects unrelated EONET categories such as individual iceberg tracking", () => {
  assert.equal(isAgricultureRelevantEonetCategory(["Sea and Lake Ice"]), false);
  assert.equal(isAgricultureRelevantEonetCategory(["Volcanoes"]), true);
  assert.equal(isAgricultureRelevantEonetCategory([]), false);
});

test("normalises official Uganda CAP alerts and preserves affected areas and validity", () => {
  const alert = normaliseDmsCapAlert({
    id: 12,
    cap_id: "urn:ug:dms:alert:12",
    title: "Heavy rainfall warning",
    severity: 3,
    severity_label: "Warning",
    area_names: ["Central Lake Victoria basin", "Central Lake Victoria basin"],
    valid_from: "2026-12-05T05:00:00+03:00",
    valid_to: "2026-12-05T10:00:00+03:00",
    cap_xml_url: "https://wids.mwe.go.ug/api/v1/cap/12",
    html_url: "https://wids.mwe.go.ug/portal/alerts/12",
  });
  assert.equal(alert?.id, "urn:ug:dms:alert:12");
  assert.deepEqual(alert?.areaNames, ["Central Lake Victoria basin"]);
  assert.equal(alert?.severityLabel, "Warning");
  assert.equal(alert?.validFrom, "2026-12-05T02:00:00.000Z");
  assert.equal(alert?.capXmlUrl, "https://wids.mwe.go.ug/api/v1/cap/12");
});

test("rejects malformed CAP alerts and URLs outside the official DMS host", () => {
  assert.equal(normaliseDmsCapAlert({ title: "Rain warning" }), null);
  const alert = normaliseDmsCapAlert({
    id: "a1",
    title: "Heavy rainfall warning",
    valid_to: "2026-12-05T10:00:00Z",
    cap_xml_url: "https://example.com/api/v1/cap/a1",
    html_url: "https://example.com/alerts/a1",
  });
  assert.equal(alert?.capXmlUrl, null);
  assert.equal(alert?.htmlUrl, null);
});

test("tracks changes to official CAP alert severity, areas and validity", () => {
  const alert = normaliseDmsCapAlert({
    id: "dms-12",
    title: "Heavy rainfall warning",
    severity_label: "Watch",
    area_names: ["Central"],
    valid_from: "2026-12-05T05:00:00Z",
    valid_to: "2026-12-05T10:00:00Z",
  });
  assert.ok(alert);
  const first = mergeDmsAlertMetadata(null, alert!, "2026-12-05T05:01:00Z");
  assert.equal(first.changed, false);
  const nextAlert = normaliseDmsCapAlert({
    id: "dms-12",
    title: "Heavy rainfall warning",
    severity_label: "Warning",
    area_names: ["Central", "Eastern"],
    valid_from: "2026-12-05T05:00:00Z",
    valid_to: "2026-12-05T12:00:00Z",
  });
  assert.ok(nextAlert);
  const changed = mergeDmsAlertMetadata(first.metadata, nextAlert!, "2026-12-05T06:00:00Z");
  assert.equal(changed.changed, true);
  assert.equal((changed.metadata.alert_history as unknown[]).length, 2);
});


test("normalises complete FEWS NET market observations without inventing missing fields", () => {
  const fact = normaliseFewsMarketFact({ country_code: "UG", product: "Maize", market: "Kampala", period_date: "2026-11-01", value: "1450.5", unit: "kg", currency: "UGX", price_type: "Wholesale", dataseries: 12345, datasource_name: "Official market survey" }, "UG");
  assert.equal(fact?.countryCode, "UG");
  assert.equal(fact?.product, "Maize");
  assert.equal(fact?.market, "Kampala");
  assert.equal(fact?.value, 1450.5);
  assert.equal(fact?.unit, "kg");
  assert.equal(fact?.currency, "UGX");
  assert.equal(fact?.seriesId, "12345");
  assert.equal(fact?.dataSource, "Official market survey");
});

test("rejects FEWS NET market records missing required observations", () => {
  assert.equal(normaliseFewsMarketFact({ product: "Maize", market: "Kampala", value: 1200 }, "UG"), null);
  assert.equal(normaliseFewsMarketFact({ product: "Maize", period_date: "2026-11-01", value: 1200 }, "UG"), null);
  assert.equal(normaliseFewsMarketFact({ market: "Kampala", period_date: "2026-11-01", value: 1200 }, "UG"), null);
  assert.equal(normaliseFewsMarketFact({ product: "Maize", market: "Kampala", period_date: "2026-11-01", value: "unknown" }, "UG"), null);
  assert.equal(normaliseFewsMarketFact({ product: "Maize", market: "Kampala", period_date: "not-a-date", value: 1200 }, "UG"), null);
});


test("keeps FEWS NET currency and measurement units separate and tracks revisions", () => {
  const fact = normaliseFewsMarketFact({
    country_code: "KE", product: "Maize", market: "Nairobi",
    period_date: "2026-11-01", value: 150, unit: "kg", currency: "KES",
    price_type: "Retail",
  }, "KE");
  assert.ok(fact);
  const first = mergeFewsMarketFactMetadata(null, fact!, "2026-12-05T10:00:00Z", "https://fdw.fews.net/api/marketpricefacts/");
  assert.equal(first.changed, false);
  assert.equal(first.metadata.reported_currency, "KES");
  assert.equal(first.metadata.reported_unit, "kg");
  assert.equal((first.metadata.price_observation_history as unknown[]).length, 1);

  const revised = normaliseFewsMarketFact({
    country_code: "KE", product: "Maize", market: "Nairobi",
    period_date: "2026-11-01", value: 165, unit: "kg", currency: "KES",
    price_type: "Retail",
  }, "KE");
  assert.ok(revised);
  const next = mergeFewsMarketFactMetadata(first.metadata, revised!, "2026-12-05T11:00:00Z", "https://fdw.fews.net/api/marketpricefacts/");
  assert.equal(next.changed, true);
  assert.equal((next.metadata.price_observation_history as unknown[]).length, 2);
});

test("does not invent currency when FEWS NET omits it", () => {
  const fact = normaliseFewsMarketFact({
    product: "Beans", market: "Kigali", period_date: "2026-11-01", value: 1200, unit: "kg",
  }, "RW");
  assert.equal(fact?.currency, null);
  assert.equal(fact?.unit, "kg");
});


test("uses the previous production value as the baseline when no revision history exists yet", () => {
  const legacy = {
    product: "Maize", market: "Nairobi", period_date: "2026-11-01T00:00:00.000Z",
    reported_value: 150, reported_unit: "kg", reported_currency: null,
    price_type: "Retail", last_seen_at: "2026-12-01T10:00:00Z",
  };
  const same = normaliseFewsMarketFact({
    country_code: "KE", product: "Maize", market: "Nairobi",
    period_date: "2026-11-01", value: 150, unit: "kg", price_type: "Retail",
  }, "KE");
  assert.ok(same);
  const unchanged = mergeFewsMarketFactMetadata(legacy, same!, "2026-12-05T10:00:00Z", "https://fdw.fews.net/api/marketpricefacts/");
  assert.equal(unchanged.changed, false);
  assert.equal((unchanged.metadata.price_observation_history as Array<Record<string, unknown>>).length, 1);

  const revised = normaliseFewsMarketFact({
    country_code: "KE", product: "Maize", market: "Nairobi",
    period_date: "2026-11-01", value: 165, unit: "kg", price_type: "Retail",
  }, "KE");
  assert.ok(revised);
  const changed = mergeFewsMarketFactMetadata(unchanged.metadata, revised!, "2026-12-05T11:00:00Z", "https://fdw.fews.net/api/marketpricefacts/");
  assert.equal(changed.changed, true);
  assert.equal((changed.metadata.price_observation_history as Array<Record<string, unknown>>).length, 2);
});
