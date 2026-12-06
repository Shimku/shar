# Strata Implementation TODO

## 1. Database Schema & Authoritative Engine
- [x] Define Drizzle MySQL tables in `drizzle/schema.ts` with zero in-memory game state (Autoscale-safe):
  - `strata_rounds`: round id, status (`waiting` | `active` | `paused` | `completed`), `expectedPlayers` (default 30), `targetMinutes` (default 4), `autoBalanceFactor`, `currentLayer` (0..5), `version`, `cellHpB64` (packed 1,200-byte Uint8Array base64), `layerMaxHpJson`, `coreHp`, `coreMaxHp`, `graffitiB64` (packed 1,200-byte Uint8Array 0..16), `graffitiOwnersJson` (packed ownership map for 20% cap & per-player wipe), `prizeText`, `charityName` (default "A charity chosen by the crowd"), `winnerDeviceId`, `winnerNickname`, `claimCode` (6 chars), `prizeChoice` (`keep` | `charity` | `split` | null), `prizeDelivered`, `surgeEndsAt`, `surgeByNickname`, `simEnabled`, `simPlayerCount`, `simTapRate`, `totalTaps`, `graffitiWipes`, `createdAt`, `completedAt`.
  - `strata_players`: per-round device id, nickname (max 16 chars, profanity-filtered), taps, coins (>= 0), combo, bestCombo, lastTapAt, chiselCharges, shockwaveCharges, oddOneOutStreak, lastOddOneOutAt, isSim, isRemoved, lastSeenAt, pendingToastsJson.
  - `strata_batches`: idempotent `(roundId, deviceId, batchId)` deduplication so retried tap/paint batches never double-count.
  - `strata_deltas`: compact per-version delta log (changed cell indices + hp + paint) so clients poll `< 3 KB` deltas instead of full snapshots when near current version.
  - `strata_events`: live event ticker entries (layer break, Crowd Surge, large graffiti/approved stamp, Core break, round start).
  - `strata_purchases`: coin and demo-paid power-up purchases with charity split GBP in pence (coin purchases add 0 to charity; Chisel £0.99 20%, Shockwave £1.99 30%, Crowd Surge £2.99 50%).
  - `strata_kind_links` & `strata_kind_claims`: Kind Link tokens, sender device id, hourly cap (5 verified links/hr), one claim per distinct device (+50 sender, +25 friend), honour system cooldown & cap (max 2/hr, +20 coins).
  - `strata_odd_attempts`: server-issued Odd One Out attempt tokens, puzzle answers, 45-second cooldown.
  - `strata_stamps`: pending image stamp queue (max 1 pending per player, max 200 KB, max 512 px, up to 24 cells), storing original upload only until approved (quantised to 16-colour palette) or rejected (deleted).
  - `strata_reports`: nickname reports (reported device id, nickname, reporter device id, optional reason, timestamp, status).
  - `strata_sounds`: persistent metadata & storage keys for all 46 named Sound Slots.
  - `strata_metrics`: lightweight rolling latency/request sample log for Host health panel.
- [x] Run `pnpm db:push` and verify migrations succeed cleanly.

## 2. Shared Sphere Geometry & Game Constants
- [x] Create `shared/strata.ts` shared by client and server:
  - Deterministic Fibonacci lattice placement for 1,200 cells across 5 shells (Glass 150, Ice 200, Stone 250, Metal 300, Crystal 300) + Core cell (index 1200).
  - Base HP: Glass 1, Ice 2, Stone 3, Metal 4, Crystal 5, Core 60; auto-balance formula showing exact maths (`expectedPlayers * 2.5 taps/s * targetMinutes * 60` vs base total HP).
  - Neighbour lookup precomputation per layer for Shockwave ring and Brush (max 12 cells) / Stamp (max 24 cells) areas.
  - 16-colour vivid graffiti palette + eraser index 0, plus RGB colour quantiser for image stamps.
  - Friendly random nickname generator ("Quiet Otter", etc.) and profanity filter (max 16 chars).
  - Exact 7 Kind Prompts and 46 Sound Slot keys.

## 3. Authoritative HTTP API (Polling & Batching, No WebSockets)
- [x] Implement REST endpoints under `/api/strata/*` in `server/strataRoutes.ts`:
  - `GET /api/strata/state`: compact delta or full base64 snapshot, player state, active Crowd Surge, pending toasts, charity total, top 5, live ticker, online count, server latency metrics.
  - `POST /api/strata/batch`: single DB transaction (`SELECT ... FOR UPDATE`), idempotent `batchId`, 8 taps/s rate limit (drop extras silently), combo + coin awards (1 coin per 5 taps + streak 10/25/50/100 bonuses +5/+15/+40/+100), Chisel (5 taps x 5 dmg), Shockwave (ring damage), Crowd Surge (2x damage for all), graffiti brush strokes (6s cooldown, 8/min, 20% player coverage cap), layer transitions, single-fire Core break & claim code generation.
  - Player endpoints: rename nickname, report nickname, winner prize choice (`keep`/`charity`/`split`), list active players for reporting.
  - Workshop endpoints: Odd One Out start (token + 3 puzzles, 45s cooldown) & submit; Kind Link create, `/k/:token` view & claim (`Give a tap`), Kind Honour claim (30s timer, max 2/hr); Buy power-up via coins or demo payment adapter (`server/paymentAdapter.ts`).
  - Graffiti stamp upload (validate <= 200 KB, <= 512 px, PNG/JPEG, max 1 pending) + status check for uploader ("Waiting for host" / "The host passed on that one.").
  - Host endpoints (PIN verified via `HOST_PIN` env default `"2026"`, cookie/header token): new round with auto-balance maths, pause/resume/start, simulated crowd config & tick trigger (DB-backed so multiple instances stay consistent), force next layer, set prize text, set charity name, reset sphere, mark prize delivered, approve/reject stamp (quantising & deleting raw upload), wipe all/player graffiti, resolve/rename/remove reported players, health panel stats, export round summary CSV.
  - Sound Slots endpoints: list slots, upload mp3/wav to persistent storage (`storagePutPublic`), stream/preview, delete.
  - Public `/api/strata/about-ledger` for live demo charity ledger on `/about`.

## 4. 3D Sphere Renderer, Materials, Particles, Audio & Clip Studio
- [x] Build `client/src/strata/SphereCanvas.tsx` with Three.js:
  - Hard cap on `devicePixelRatio` (`<= 2`), near-black background, calm lighting, soft bloom/halo around Core.
  - Distinct layer materials: Glass (frosted translucent pale cyan + Fresnel rim), Ice (milky blue-white + internal cracks), Stone (warm grey matte rough), Metal (brushed gunmetal + sharp specular), Crystal (deep violet faceted + inner glow), Core (pulsing warm gold glimpsed through gaps).
  - Visible crack progression on damaged tiles, vivid graffiti colour tinting (preserved in Lite mode).
  - Material-specific particle bursts on tile breaks, outward layer-collapse flourish + light screen shake, Shockwave ripple visual.
  - Drag to rotate, pinch to zoom, gentle auto-rotation.
  - Automatic Lite mode when FPS drops, plus manual Reduced Motion / Lite mode toggle.
  - 4-second Core reveal cinematic (dim, pulse, crack open, gold light flood) working on `/` and `/screen`.
- [x] Build `client/src/strata/soundEngine.ts`:
  - Uses uploaded Sound Slot file when present, else WebAudio-synthesised placeholders for all 46 slots.
  - Random variant selection, +/-5% pitch variation, max 8 simultaneous voices + ducking when many cells break within 100 ms, ambient loop crossfade per layer, delayed layer collapse after low rumble, iOS unlock on first tap, mute toggle, quieter `/screen` mode behind "Enable sound".
- [x] Build `/clips` (`client/src/pages/Clips.tsx`): clean black page, material shatter loops (3s + 1s gap), Core reveal (5s), Graffiti on Glass (3s), Play/Pause, Hide controls + cursor button.

## 5. Pages & UX (UK English, Zero Em Dashes)
- [x] `/` (`client/src/pages/Home.tsx`): full-screen 3D sphere, first-tap fade prompt, slim layer progress bar, coins/combo/taps HUD, Paint/Play toggle + 16-colour brush/eraser + stamp upload flow, Workshop bottom sheet (Earn + Buy + Demo Checkout), nickname edit + Report nickname, settings (Sound, Haptics, Reduced Motion, Lite mode), connection status dot / Weak signal / Offline practice fallback after 10s, Core reveal + winner claim code & prize choice / participant thank-you, Mirelo footer & `/about` link.
- [x] `/screen` (`client/src/pages/Screen.tsx`): 16:9 spectator display, fullscreen + Enable sound buttons, rotating sphere with live graffiti, large QR code + short URL, Welcome state, Final stretch state, layer timeline, online count, taps/s, layer progress ring, top 5 excavators, charity total, live event ticker, "Crowd sim on" badge, "Crowd Surge by ..." banner, "Painted by ..." credit, Mirelo footer.
- [x] `/host` (`client/src/pages/Host.tsx`): PIN login, round controls + auto-balance maths, pause/resume/start, simulated crowd controls + slider, force next layer, prize/charity inputs, reset with confirm, winner claim code + prize choice + Mark prize delivered, link to `/host/sounds`, Graffiti stamp approval queue, Wipe graffiti controls, Nickname reports moderation, Health panel, Export round summary CSV.
- [x] `/host/sounds` (`client/src/pages/HostSounds.tsx`): PIN-protected list of all 46 slots with mp3/wav upload, preview, and delete.
- [x] `/k/:token` (`client/src/pages/KindLink.tsx`): warm landing page with "Give a tap" button awarding +50 sender / +25 friend and entering `/`.
- [x] `/about` (`client/src/pages/About.tsx`): three clear UK English sections ("The prize", "Where the money goes" with power-up table, "Fair play") + live DB-backed "Given so far (demo total)" ledger.

## 6. Verification, Load Testing & Delivery
- [x] Verify zero em dashes (`—`) anywhere in client UI copy and zero mentions of "energy".
- [x] Start dev server via `webdev.config` `PUT runtime/dev-commands` and verify `/api/health` and `/manus-routes.json`.
- [x] Write and run automated integration + concurrency + 60-client load tests verifying:
  - Two clients tapping converge to identical state; idempotent retry drops duplicates; rate limit enforces 8 taps/s; offline queue flushes cleanly with zero lost taps/coins.
  - Host reset, simulated crowd, Kind Link cross-device credit, coin Chisel purchase, demo paid Crowd Surge charity update, graffiti brush sync, stamp hidden until host approval then visible, host wipe, nickname report, single-fire Core reveal & claim code, CSV export.
  - 60-client load test: 451 batches (902/902 taps persisted, 0 errors), avg 1.35s / max 2.24s latency, avg 928 B / max 1,730 B payload.
- [x] Run `pnpm check`, `pnpm build`, and commit/push checkpoint to `origin/main`.
