# SOLVI.help v0.2.256 — Call Another World

**Release candidate, based on v0.2.255.** New feature development for the Twilio Voice AI Hackathon. Do not install straight into production before running the existing watcher validation and staging checks. No external service, GitHub repository or production database has been changed by preparing this archive.

## 1. Source audit and scope

- `backend/server.py` already persists `rooms`, `room_scenes` (revision + JSON payload), `robot_memories`, `robot_relationships`, `robot_work_orders`, `robot_group_intents` and scene snapshots in SQLite. Existing server AI endpoints reason about tasks but the physical executor is the browser.
- `js/robot-life.js` calls browser life leases and receives actual arrival receipts. `js/studio.js` passes a `canRun` predicate requiring visibility, online/authenticated status and matching active room. `server.py` explicitly calls it a browser-only roaming lease (22 seconds).
- `js/robot-autonomy.js`, `js/editor.js`, `js/robot-pathfinding.js`, `js/scene-physics.js` and `js/robots.js` execute richer navigation, animation, construction, physics and camera observations. They are intentionally retained for ordinary realms.
- `js/live.js` already receives `scene-changed` events. `SceneEditor.acceptRemoteRevision()` uses revision ordering and fetches a fresh scene if there is a gap. Reuse this protocol instead of a second scene database.
- `solvi-watch.sh` expects `manifest.json`, complete `app/`, SHA-256 checksums, monotonically increasing versions, local asset preservation and existing tests. The candidate ZIP follows this layout. Existing watcher can be kept; its backend test gate now also executes the new runtime tests.

### What the candidate implements

A deliberately limited headless executor for explicitly opted-in, owner-controlled realms. It supports structured scene surveys, straight-line ground movement in primitive-only arenas, and incremental construction of one to eight cubes, spheres or cylinders. Existing avatars retain names, brain/personality fields and models. Robots with `initiative` or `initiativeMove` enabled survey their realm independently of human presence; those with movement initiative can queue short patrols. A survey is a real inspection of saved scene data, **not rendered camera vision**. Construction is a logical server action attributed to a robot, not a simulated grasping or tool-use animation.

No automatic migration of old browser work orders or group intents. Legacy realms continue using their current executor. No changes to user-owned GLBs. The main realm is deliberately excluded from the feature flag. The pilot is a logical world, not a new headless implementation of all Rapier/Three.js behaviours. Movement uses approximate conservative planar circles and discrete scene checkpoints, not swept mesh collision or visually smooth animation. Use small standard avatars and a flat empty arena for the first demo. The server refuses complex geometry for move/build rather than pretending to understand it.

## 2. Architecture

```mermaid
flowchart TD
  Phone[Ordinary telephone] --> Twilio[Twilio Programmable Voice / Conversation Relay]
  Twilio -->|signed HTTPS, PIN, one-use ticket| Gateway[Flask voice_bridge.py]
  Twilio <-->|WSS prompt / text / interrupt| Gateway
  Gateway -->|direct Responses API, bounded JSON| Model[Meta Muse Spark]
  Gateway -->|explicit caller confirmation| Queue[Durable task queue]
  Operator[Authenticated realm owner API] --> Queue
  Queue --> Runtime[Persistent runtime independent of viewers]
  Runtime -->|one transaction: scene + task + receipts| DB[(Existing SQLite)]
  Runtime -->|revisioned scene-changed| WS[Existing Flask WebSocket hub]
  DB -->|snapshot + activity status| Browser[Three.js / WebXR observer]
  WS --> Browser
```

The existing single Gunicorn worker starts an independent daemon runtime on import, without a request or client. One tick per second checks each opted-in realm; active tasks execute a bounded step no more often than every two seconds. A separate bounded publisher queue prevents slow WebSocket sends from blocking world updates. Dropped publication is recoverable through a browser status poll and authoritative revision fetch. The existing systemd restart policy restarts the worker; the next tick resumes committed task progress from SQLite. Downtime is not simulated retrospectively. No continuous GPU inference is needed. The current single-worker deployment is a prerequisite; do not turn on Gunicorn preload or add workers without separating the runtime and implementing cross-process event delivery.

### New data tables (additive, no destructive migration)

| Table | Purpose |
|---|---|
| persistent_jobs | Per-room, per-robot task specifications, source, due time, state, progress and completion receipts |
| persistent_robot_state | Current activity, next idle time, pause state |
| persistent_realm_state | Server heartbeat independent of browser presence |
| voice_tickets | Hashed, expiring, single-use call tickets bound to CallSid and realm |

Task states: `queued`, `running`, `completed`, `blocked`, `cancelled`. Per-robot tasks are serial; separate robots can progress in the same tick. A transaction uses `BEGIN IMMEDIATE`, updates the existing `room_scenes` revision and payload, job progress, and receipts together. The existing snapshot helper preserves pre-change scenes. IDs derived from job/part indexes and idempotent owner task IDs prevent retry duplication. Terminal task history and runtime-only memory entries are bounded. Failed tasks stop; they do not silently claim success. Stop cancels queued/running tasks and pauses idle activity while retaining committed objects. Submit a new task to resume.

### API contract

Existing account `Authorization: Bearer <profile token>` and `X-Solvi-Tab` headers remain mandatory for browser/owner API access. Do not use real tokens in public examples.

- `GET /api/persistent/status?room=twilio` — revision, object count, heartbeat, connected browser count, robot positions/activities, recent task receipts. Authenticated observer; follows existing realm visibility.
- `POST /api/persistent/task` — only the realm owner may queue or pause a named robot. JSON:

```json
{"room":"twilio","robot_id":"YOUR_EXISTING_ROBOT_ID","task_id":"0123456789abcdef0123456789abcdef","task":{"action":"build","shape":"sphere","color":"pink","count":8,"x":-12,"z":7}}
```

Use a fresh 32-character hexadecimal task ID per distinct request; retries use the same ID. Other task bodies: `{"action":"survey"}`, `{"action":"move","x":5,"z":0}`, `{"action":"stop"}`. Build places objects 3 m apart along positive X; coordinates are limited to [-15, 15]. Only simple allowed shapes/colours. Maximum 512 scene objects, 16 active tasks per room, 40 telephone tasks per room per day. Actual collision testing uses approximate planar bounds; this is not the existing Rapier navigation engine.

Managed realms reject direct browser scene mutation, legacy robot calls and room setting changes; socket mutation traffic is blocked. Existing presence, chat and signalling remain possible. The UI shows a server activity/heartbeat status in chat and performs revision reconciliation. Browser permissions are advisory; server checks enforce the pilot boundary. Global asset maintenance remains part of the existing application. Do not enable the pilot for sensitive customer data or other users' realms.

## 3. Install and configure (staging first)

1. Keep a copy of the original release and back up the production SQLite database using SQLite's backup mechanism (not a raw copy of a live WAL database). Validate a staging deployment and review the existing repository's local changes, asset permissions and release number. If production is already newer than 0.2.255, rebase the candidate rather than downgrading.
2. Use the existing `solvi-watch.sh` with the candidate ZIP, **dry run first**. Stop the normal watcher before copying an untested candidate into `updates/`, because it automatically deploys. `./solvi-watch.sh --dry-run` will run its full validation and GitHub/Ubuntu preflight without publishing. It requires npm/Python package downloads and configured Git/SSH access. The candidate itself has not run this full gate here.
3. After successful staging, publish via your normal approved watcher process. All persistent functionality is disabled by default. The installer adds `realm_runtime.py` and `voice_bridge.py` to its deploy/rollback module list and adds an exact `/ws/voice` upgrade location to the existing Nginx snippet. Existing `/ws` and `/api/` remain intact.
4. Sign into SOLVI as the intended owner. Create an isolated `twilio` realm with a descriptive title, or clone a simple realm and use its actual slug. **Before enabling the flag**, create Jess and optionally Elox. Use the default avatar, set Jess at (0,0,0), Elox at (-5,0,-5), normal scale, no seating/storage, no complex geometry. Enable initiative for inspection and optionally initiativeMove for patrol. For the first construction demo, leave movement initiative off so the site stays clear. Save and export the realm. Choose the realm's owner deliberately; only its owned robots are eligible. Ordinary realms are unaffected.
5. In the existing protected `/etc/solvi-help.env`, add these settings (values are placeholders, never commit them):

```dotenv
SOLVI_PERSISTENT_REALMS=twilio
SOLVI_VOICE_REALM=twilio
SOLVI_VOICE_ORIGIN=https://solvi.help
SOLVI_VOICE_MODEL=muse-spark-1.3
SOLVI_VOICE_PIN=REPLACE_WITH_RANDOM_6_TO_10_DIGITS
TWILIO_ACCOUNT_SID=REPLACE_WITH_ACCOUNT_SID
TWILIO_AUTH_TOKEN=REPLACE_WITH_AUTH_TOKEN
# Reuse your existing server-side MODEL_API_KEY / model key file.
```

`SOLVI_PERSISTENT_REALMS` supports comma-separated owned realm slugs; voice is limited to one configured realm, not arbitrary caller-specified access. Protect the env file (`chmod 600`), never copy it into Git or the web root. The PIN must be digits; the bridge remains disabled if any required settings are invalid. Restart `solvi-help.service` and inspect its logs. If you need to edit a pilot realm again, remove it from `SOLVI_PERSISTENT_REALMS`, restart, edit as owner, then re-enable. Do not toggle while active tasks are expected to run; paused/offline time is not simulated. Existing durable jobs remain and resume if re-enabled. To roll back, disable the feature flag and restore tested code; additive tables and committed objects remain.

6. In Twilio Console, enable Conversation Relay under Voice Privacy & Security and accept the applicable terms. Use a Voice-capable number on an account with Conversation Relay access. Set incoming-call HTTP POST webhook to `https://solvi.help/api/voice/incoming`. It returns a DTMF PIN Gather pointing to `/api/voice/pin`, then TwiML `<Connect><ConversationRelay url="wss://solvi.help/ws/voice">` after a valid PIN. The URL signature is verified against the exact configured public origin. Validate real Twilio webhook and WSS signatures behind Nginx before judges use it. No call recording is implemented by SOLVI; avoid logging transcripts or PINs and review provider privacy terms.
7. Call the number. Authenticate with the PIN. Say "status", then "connect me to Jess", then "build eight pink spheres starting at x minus twelve, z seven". The Meta model proposes structured JSON; the server validates it, speaks a clear confirmation, and only an explicit yes commits a durable task. Hang up while construction is active. On reconnect, query status and observe the new scene revision. The bridge handles `prompt.last`, `interrupt`, and text responses; a new turn abandons the old inference result. Model response is whole-text rather than token-streamed; benchmark and improve latency before submission. One call is limited to five minutes and 30 turns; at most three concurrent relay sockets. No outbound calling, SMS, arbitrary world edits, real-world actions or arbitrary code execution.

## 4. Verification

Run `python3 backend/test_persistent_runtime.py` directly without dependencies. It exercises no-client execution, restart persistence, realm isolation, idempotency, collision blocking, pause, rollback, opt-in, ticket replay, signatures and validated model intents. Run `python3 backend/test_nginx.py`, `bash -n backend/install-ubuntu.sh`, and `node --check js/studio.js`, `node --check js/editor.js`.

Full watcher gate: `npm install`, `npm run vendor`, `npm test`, `pip install -r backend/requirements.txt`, run `backend/test_api.py` using an isolated data directory. The existing test gate now includes the 12 pure runtime tests plus Flask integration checks (not run in the preparation environment). The selected static Node tests are `release-256-persistent-realms`, `release-255-media-quota`, `release-195-public-readme-about`, and `release-192-wordmark-rainbow` (15 tests total).

Required live acceptance checks:

1. Zero browser clients; API observes a heartbeat and advancing task/scene revisions. Close all viewers, including admin windows; a REST poll does not count as a WebSocket viewer.
2. Kill/restart only the staging API during a task; verify resume from the committed index, no duplicated IDs and no fabricated completion.
3. Two clients reconnect and converge on the same scene; simulate a missing delta and observe revision recovery.
4. Signed actual PSTN call, valid PIN and account; invalid signature/PIN and reused ticket rejected; failed model access produces no mutation; test spoken interruption, corrections, silence, hangup-before-confirmation and hangup-after-confirmation.
5. Check a second non-managed realm: legacy work orders, chat, avatar control, XR and room settings remain unchanged.
6. Run real calls from the UK and from a test caller outside the UK; confirm number reachability, provider account limits, voice quality and billing. Test low latency with actual model credentials; measure end-of-speech to first audible response. Set provider spend controls before sharing the number.

Known blockers in preparation environment: Flask, flask-sock, gunicorn and npm dependencies unavailable offline. Live Twilio, real Meta inference, Nginx on Ubuntu, WebXR rendering, full app regression and production deployment have not been tested. This is a release candidate, not a production guarantee.

## 5. Architecture after the pilot

Do not extend the Python circle approximation into a second complete 3D engine. Instead separate authoring/rendering, execution, durable state and perception:

- **Shared scene contract:** authoritative per-realm object IDs, transforms, collision geometry, robot IDs, task IDs, versioned actions, authority epochs and revision checks. Support per-robot server/client modes and explicit ownership transfer only after acknowledgement, rather than the initial read-only managed realm switch.
- **Dedicated executor:** a systemd-managed Node worker using the existing JS logic and headless `@dimforge/rapier3d-compat` physics, without `document`, WebGL or XR. Extract browser-dependent parts of `js/robot-autonomy.js`, `robot-pathfinding.js`, `robot-life.js`, `editor.js` and construction into pure functions and adapters. A bounded fixed-step simulation, spatial index, navigation and semantic scene model should execute real robot locomotion, collision, cargo, construction and transport. Share rules with the browser so a robot does not appear to behave differently under each executor. Persist pose checkpoints and durable job receipts, not full-scene writes at 60 FPS.
- **Durable execution ownership:** SQL leases with fencing tokens, renewal, recovery and job idempotency; one authoritative writer per robot/realm; no duplicate clients, no runtime takeover of unverified browser work orders. Migrate existing work orders by explicit conversion and verified checkpoint. In a scaled deployment, use transactional outbox + event stream/broker and possibly PostgreSQL instead of the in-process publisher; retain revisioned snapshots.
- **Perception:** server scene graph queries are not vision. Add a separate on-demand headless WebGL renderer (e.g. Chromium with software/GPU acceleration) only for real rendered robot views; store actual timestamped camera frames and label stale or unavailable observations. Run visual inference on bounded budgets. No need to render when tasks are purely logical.
- **Voice:** per-robot routing, separate stable Twilio TTS voices (verify voice IDs and license), per-call ephemeral context, persisted consented conversational summaries, natural confirmation/repair, interruption-safe token streaming, model latency measurements, optional outbound completion calls with explicit opt-in. Add Twilio Agent Connect only if it adds measurable value; Conversation Relay already satisfies the integration requirement.
- **Security and operations:** per-realm access capabilities, owner delegation, per-caller budget/rate limits and quotas, explicit pause, task receipts, backups and service monitoring; never allow free-form model code or arbitrary database/URL access. Add a judge-friendly read-only guest viewer before going public, and keep test realms separate from real user worlds.

## 6. Twilio Devpost entry — Call Another World

Suggested track: Voice-First NPC. The inhabitant is a persistent embodied character; voice access is not a generic chatbot. The first release includes a dispatcher and named robot persona selection using the existing brain data, plus real task execution. Focus on creators, educators, collaborative spatial design and people who cannot or do not want to wear a headset. It makes the telephone an accessible alternative interface, not a claim of tested accessibility compliance.

**Video, 2:40 target (only claim what the live demo proves):**

| Time | Shot / content |
|---|---|
| 0:00–0:13 | Real phone call, already authenticated; "Jess, what's happening in your world?" Show phone and actual live response. Do not expose PIN/token. |
| 0:13–0:35 | Ask to build eight pink spheres at the prepared site. Let the robot read back exact proposal, then confirm. Show server task receipt or terminal. |
| 0:35–0:55 | Close browser viewers, hang up. Show a real authenticated CLI status with zero connected clients and revision/objects advancing. |
| 0:55–1:25 | Call again for progress. Reopen browser or headset and show actual saved geometry. Verify the robot's identity and state. |
| 1:25–1:50 | Demonstrate a correction/interruption or blocked request. Make the response natural and truthful. |
| 1:50–2:20 | Explain Twilio Conversation Relay, direct model call and durable task execution with the architecture diagram. |
| 2:20–2:40 | Show why the experience matters: continue your work by calling the same world from anywhere; link and project name. |

If an interruption or collision fails in live tests, fix before recording, do not edit the video to imply a functionality that doesn't exist. Choose one test realm with clear construction coordinates and deterministic reproducible actions. Keep a known baseline backup; reset between judge tests only with explicit owner action, not mid-session. A judge should be able to dial the actual number, obtain clear instructions, use provided credentials/PIN and inspect a real scene; do not require a VR headset.

**Submission checklist:** register; Twilio account, access and credits; public repository with detectable open source license; review rights to bundled avatar/GLB, icons, vendor code and prior hackathon contributions before licensing (no license added by this candidate); new commit history showing work after 1 December 2026; short public YouTube video; description; reachable telephone number and judge credentials; keep hosting and voice budget running throughout judging until 16 February 2027. Submission deadline 26 January 2027 01:00 GMT (25 January 17:00 PST). Promo-code request deadline 22 January noon PT; promo expiry is submission deadline, so fund judging separately. No guarantee of winning or eligibility; review the rules.

Official references:
- https://twilio.devpost.com/
- https://twilio.devpost.com/rules
- https://www.twilio.com/docs/voice/conversationrelay/onboarding
- https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
- https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
- https://www.twilio.com/docs/voice/conversationrelay/best-practices
- https://www.twilio.com/docs/usage/security
