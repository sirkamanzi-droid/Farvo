# Omulimi Farmer Identity — Data Architecture v1

## Status

Implemented as an additive production migration. This document describes the current data model and the compatibility boundary during the application transition.

## Core model

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "permanent identity"
  PROFILES ||--o{ COOPERATIVE_MEMBERSHIPS : "membership history"
  COOPERATIVES ||--o{ COOPERATIVE_MEMBERSHIPS : "membership"
  PROFILES ||--|| FARMER_PREFERENCES : "preferences"
  AUTH_USERS ||--o{ FARMS : "owns or manages"
  FARMS ||--|| FARM_LOCATIONS : "location"
  FARMS ||--o{ FARM_PLOTS : "contains"
  FARMS ||--o{ FARM_CROPS : "grows"
  FARMS ||--o{ FARM_LIVESTOCK : "keeps"
  FARMS ||--o{ FARM_EVENTS : "history"
  FARM_PLOTS ||--o{ FARM_CROPS : "optional plot allocation"
```

## Identity and cooperative membership

- `profiles` remains the permanent farmer identity, keyed to `auth.users.id`.
- Farmer code remains unique.
- Phone numbers remain optional during the compatibility period, use E.164 format, and now have a partial unique index when present.
- `cooperative_memberships` stores each cooperative membership as a dated record.
- A partial unique index permits only one membership with `ended_at IS NULL` per farmer.
- A profile trigger mirrors `profiles.cooperative_id` into the membership history. Changing the cooperative closes the previous membership and creates the new active membership in the same database transaction.
- `profiles.cooperative_id` remains as a compatibility pointer for existing application code; it is not the historical record.

## Farmer preferences

- `farmer_preferences` separates communication and decision preferences from permanent identity.
- It stores language, preferred contact channel/time, decision style, privacy consent and proactive-contact consent timestamps.
- A profile trigger keeps this table synchronized while existing identity-confirmation RPCs continue to work.
- The existing RPC signatures are retained. The farmer identity/account RPCs now read preference values from `farmer_preferences`.

## Farms and locations

- `farms` remains the parent record and supports multiple farms per farmer.
- `farm_locations` stores farm-specific geographic identity, coordinates, accuracy, source, capture time, administrative-unit IDs and verification status.
- Existing location columns on `farms` remain as a compatibility mirror. A database trigger keeps `farm_locations` synchronized on insert and location updates.
- The app's farm loader now reads location values from `farm_locations`, with a fallback to legacy farm columns if a location row is absent.

## Farm assets and intelligence history

- `farm_crops`, `farm_livestock`, and `farm_plots` remain separate farm-level records.
- `farm_events` remains the append-only history for farmer actions, Kato guidance and system events.
- Existing crop/livestock catalogue IDs remain optional; legacy text values and historical records are preserved.
- Composite foreign keys now enforce that a farm asset, plot, event, notification, or intelligence record with a farm ID belongs to the same farmer as its `user_id`.
- Nullable farm links remain nullable for historical Kato and soil records that were not associated with a selected farm.

## Security

- RLS is enabled on all three new tables.
- Farmers can read only their own membership history, preferences and farm locations.
- Authenticated clients cannot directly insert, update or delete membership/preferences/location rows.
- Synchronization is performed by tightly scoped database triggers.
- Existing farm ownership policies remain in place; composite foreign keys add database-level cross-owner integrity.

## Migration and compatibility

Migration: `20261223180000_complete_farmer_identity_data_architecture.sql`

- Existing profiles, farms, crops, livestock, plots, events and intelligence records are not deleted.
- Existing cooperative links are backfilled into active membership records.
- Existing profile preferences are backfilled.
- Existing farm locations are backfilled.
- Legacy profile and farm columns remain available while the application transitions.
- No farmer variety-selection UI is reintroduced.

## Verification checklist

- Each existing profile has one current membership matching its legacy cooperative pointer.
- Each existing farm has one matching farm-location record.
- No farm-location row has a different owner from its parent farm.
- Existing farm child records passed the composite owner/farm relationship validation.
- Identity RPC signatures remain unchanged.
- The app reads farm location from the normalized location table.
- Membership history is displayed during farmer identity confirmation.
