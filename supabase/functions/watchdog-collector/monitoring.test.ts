import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyEonetGeography,
  createEonetObservationSnapshot,
  mergeEonetObservationMetadata,
  isAgricultureRelevantEonetCategory,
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
