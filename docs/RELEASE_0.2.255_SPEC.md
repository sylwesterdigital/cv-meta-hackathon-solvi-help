# SOLVI.help v0.2.255 — Media storage quota release

## Baseline

Complete release built **directly from production v0.2.252**, not the later undeployed 0.2.253/0.2.254 packages. No new vehicle drive mode is included. The production v0.2.252 Amorphous Geometry, static Vehicle Lab and `/ai` routes remain.

## Change

- `backend/server.py`: `SOLVI_MEDIA_QUOTA_MIB` defaults to `1024` (1 GiB = 1,073,741,824 bytes), enforced through `SOLVI_MEDIA_QUOTA_BYTES`.
- Both `/api/media` and realm-import media limits use this same value; 75 MiB no longer appears in those checks.
- 12 MiB single upload/media import limit and 100 MiB Flask request cap are unchanged.
- Service deployment uses the existing watcher; no database migration, media deletion or separate patch command.
- Runtime error reads `User media quota exceeded (1024 MiB)` at the default setting.

## Deployment acceptance

1. Put the intact ZIP in `updates/`, run the existing watcher (`./solvi-watch.sh --once`), and require all tests, the SHA-256 manifest, Flask health, and public HTTPS health to pass.
2. Verify `/api/health` reports `version: 0.2.255`.
3. Upload a normal valid head-camera JPEG in the browser (must stay below 12 MiB). Confirm no previous `75 MB` rejection appears merely because total storage exceeds 75 MiB.
4. Confirm a single media upload above 12 MiB is still rejected with HTTP 413.
5. Confirm realm archive media imports count against the same per-user 1 GiB quota.
6. Do not clear media, change realms, reset the database, or modify service credentials.

## Cautions

1 GiB is **per account**, not per realm. Enough disk space must be available for the number of users and retained captures. No automatic retention/cleanup is included. Provider-side limits or browser network errors are unchanged.
