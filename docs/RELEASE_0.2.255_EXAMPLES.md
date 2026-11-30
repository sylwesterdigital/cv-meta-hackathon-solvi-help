# SOLVI.help v0.2.255 — Example instructions and tests

**Release baseline:** Production v0.2.252; the only runtime change is the per-account aggregate media quota.

1. **Camera/media test:** Open an existing robot's **Brains → Vision → Capture eyes** and save an authentic capture. Files below 12 MiB remain eligible even once the account exceeds 75 MiB of stored media, until the new 1 GiB quota is reached.
2. **Creative scene test:** `@Albert please build one small sculpture from a sphere and two cubes in a clear part of this realm.` The ordinary existing creative-work behavior is unchanged.
3. **Scene-awareness test:** `/ai Explain the purpose of SOLVI head-camera images and how uploaded images are stored.` This uses the v0.2.252 `/ai` feature; it is not a new feature in this release.
4. **Amorphous test:** Add → Geometry → Amorphous; save and reload one rock with Glow enabled. No saved-geometry schema changes are expected.
5. **Static Vehicle Lab test:** Open Meta Vehicle Lab; create a vehicle collection and reload. This production baseline does **not** include the undeployed later drivable Vehicle Lab prototype.
6. **Watcher checks:** Verify the new backend error text contains `1024 MiB`, while the per-file `File too large` limit still applies above 12 MiB. The backend check is server-side; no application setting is required.
