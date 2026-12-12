# GPS Tag

Real-world multiplayer tag on a live map, for iOS and Android. One host picks a spot and a
circle; the circle shrinks continuously around its original centre while players run Classic Tag,
Infection, or Hide & Seek Tag. Tagged players confirm on their own phone. Games run over the
internet, local Wi-Fi with no internet, or Bluetooth / Wi-Fi Direct with no network at all, and the
app switches between them on its own.

```
packages/core   Game engine + sync protocol (pure TypeScript, no dependencies, 41 tests)
app             Expo SDK 58 / React Native 0.88 app (Expo Router, Mapbox, Firebase)
functions       Firebase Cloud Functions (authoritative coordinator, server clock, push)
firestore.rules Security rules — including server-side enforcement of location visibility
```

## How it works

**One rulebook everywhere.** Every rule lives in `packages/core/src/reducer.ts`: roles, the
head start, tag confirmation, out-of-bounds eliminations, pausing, host reverts, timer expiry and
win conditions. It is a deterministic function `(state, event) → state`. The Cloud Function, the
host phone and every player's phone run the same code, so they cannot disagree.

**One authority per game.** Actions (`Intent`s) are sent to a single coordinator, which numbers
them into an ordered event log:

- *Online-only games:* the Cloud Function `processIntent` commits each intent in a Firestore transaction.
- *Offline-capable games (default):* the host's phone is the coordinator. When the host has
  internet it also mirrors the game to Firestore, so remote online players can join. If the host
  leaves, the earliest-joined player's phone takes over automatically.

**The circle is a pure function of time.** `gameClock(state, now)` gives the radius, the timer,
the countdown and the head start from the start time and accumulated pauses. Every phone estimates
the authority's clock (server time, or the host's clock over the mesh) with a Cristian-style
round-trip estimator. The circle is never "sent". Each phone computes it and arrives at the same
answer to within milliseconds.

**Every link at once.** `GameSession` sends each message over every connection that is up:
Firebase, local Wi-Fi (TCP + Bonjour) and Bluetooth/Wi-Fi Direct (Google Nearby Connections on
Android, Multipeer Connectivity on iOS). Messages are deduplicated by ID, so switching connections
is just one path going quiet while another keeps working. Nothing restarts. The phone also:

- keeps a persistent outbox and retries until each action is committed or rejected,
- repairs gaps in the event sequence from snapshots,
- relays messages for phones out of range of the host (a mesh with deduplication and a hop limit),
- bridges cloud and mesh, so a phone with mobile data carries offline neighbours' actions to the cloud.

**Safety against bad data.**
- A tag counts only when the tagged player confirms it on their own phone, through a confirmation sheet.
- GPS proximity only suggests who the tagger was.
- Out-of-bounds elimination requires a continuous run of fixes in which the *whole* accuracy
  circle is outside, spanning the full grace period, with no gaps.
- Fixes worse than the host's accuracy limit never count against anyone.
- Mock locations and impossible speeds are flagged to the host, never acted on automatically.
- Duplicate confirmations are idempotent.

## What is implemented

- **Map.** Mapbox, Google-Maps-style: streets, terrain and satellite styles; light and dark themes;
  rotate, pitch and compass; recenter, north-up and fit-circle buttons; animated player markers; a
  GPS puck; distance and bearing to any player.
- **Boundary.** One continuously shrinking circle that never moves, with optional host-enabled
  steps, a shaded out-of-bounds area, the final-size ring, no-go zones (roads, private property),
  edge warnings, and an out-of-bounds countdown.
- **Modes.**
  - Classic Tag: Tagger red, Runners green, tagged players grey.
  - Infection: tagged Survivors turn orange and join the Infected, with live counts.
  - Hide & Seek: a head start, Hiders hidden from Seekers, and an optional Hiders-see-each-other rule.
- **Tag confirmation.** I GOT TAGGED / I'M INFECTED / I'VE BEEN FOUND appears only for eligible
  players and only while play is live. It opens a confirmation sheet with an optional "who tagged
  you". The host can restore disputed tags, even one that just ended the game.
- **Visibility.** Everyone / hunters only / teammates only; Hide & Seek overrides; spectators.
  The same rules are enforced by Firestore security rules, so hidden players' positions cannot be
  read from the server.
- **Lobby.**
  - Join by 6-character code, QR code, invite link (`gpstag://join?code=…`) or nearby discovery.
  - Players list with role assignment, shuffle and remove.
  - Rules preview, start countdown, and a button to download this game's area for offline use.
- **Host settings.** Everything the spec lists: name, mode, players, duration, centre, radii,
  shrink start, speed (or "finish by the end"), grace, head start, visibility, accuracy limit,
  rejoin, pause, and offline play.
- **HUD.** Timer, mode, players remaining, role, connection indicator (Online / Local Wi-Fi /
  Bluetooth / Reconnecting / Offline), short banners, distance to the nearest relevant player,
  SOS emergency pause, and the host panel.
- **Hands-free play.** Alerts are spoken aloud and vibrate, so nobody has to look at their phone
  while running. Backgrounded phones get local notifications, plus Expo push notifications when
  online.
- **Background GPS.** Adaptive cadence based on movement, battery and how close you are to the
  edge. Uses an Android foreground service and iOS background location.
- **Results and stats.** Winner, duration, tags, infections, survival times, rankings and a
  timeline. History and personal stats are stored on the phone and synced when online.
- **Offline maps.** Download an area (several styles), view progress and storage, delete areas.
- **Safety and privacy.** Age gate (13+), clear consent for location sharing, emergency pause for
  anyone, a host "stop — unsafe" control, and location sharing that stops as soon as you are out or
  leave.

## Setup

1. Install: `npm install` (from the repo root; npm workspaces).
2. Copy `app/.env.example` to `app/.env` and fill in:
   - `EXPO_PUBLIC_MAPBOX_TOKEN`: a Mapbox public token.
   - `EXPO_PUBLIC_FIREBASE_*`: the web app config from your Firebase project. Leave these blank to
     run fully offline with no backend.
   - `EAS_PROJECT_ID`: optional, needed for push notifications.
3. Firebase: enable **Anonymous** sign-in and Firestore, then deploy:
   ```bash
   cp .firebaserc.example .firebaserc   # set your project id
   npx firebase-tools deploy --only firestore:rules,firestore:indexes,functions
   ```
4. Build the app. It uses native modules, so it will not run in Expo Go. The `preview` profile in
   `app/eas.json` makes a standalone app you install directly (an APK on Android; ad-hoc on iPhone,
   which needs an Apple Developer account and the iPhone registered with `eas device:create`):
   ```bash
   cd app
   npx eas-cli@latest build --platform android --profile preview
   npx eas-cli@latest build --platform ios --profile preview
   ```
   `.env` is not uploaded to cloud builds, so set the token there with
   `npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_MAPBOX_TOKEN --value pk.… --visibility plaintext`.

Local backend: `npx firebase-tools emulators:start` and set `EXPO_PUBLIC_USE_FIREBASE_EMULATORS=1`.

## Testing

```bash
npm test             # engine + multi-device sync simulations (vitest)
npm run typecheck    # core, app, functions
npm run lint -w app
```

The sync tests run real `GameSession` instances over a simulated network, with clock skew of
several seconds per phone and links that can be cut at any moment:

- a chain of 5 phones where the far end reaches the host only through 3 relays,
- snapshots fragmented across small Bluetooth frames,
- host failover,
- internet dropping mid-game, with Bluetooth bridging through a neighbour,
- a phone fully offline for a minute, then reconnecting and converging,
- an intent arriving over two paths but committed exactly once,
- visibility enforcement,
- automatic out-of-bounds elimination,
- the synchronized timer ending the game on every phone,
- **40 phones** in a patchy park-wide mesh (a third with mobile data) playing a full Infection game
  while links drop and restore, ending with identical state and synced clocks on every phone.

## Verified here vs. still to verify on devices

This was built in a cloud container with no phones, simulators or Android/iOS SDKs. What was verified:

- the TypeScript engine, sync and mesh logic (41 tests),
- the app and functions typecheck and lint cleanly,
- Metro production bundles build for Android and iOS,
- `expo prebuild` generates the expected Android permissions, iOS background modes, Bonjour
  services, permission prompts and deep links.

Still to verify on real devices:

- **Native builds and field behaviour**: GPS quality, battery use, Bluetooth range and Mapbox
  offline packs. Mapbox may require a secret download token for native builds; check the current
  `@rnmapbox/maps` install docs.
- **`expo-nearby-connections` on SDK 58.** Its author lists compatibility up to Expo 55. Nearby
  (Android) and Multipeer (iOS) **do not interoperate**, so mixed iPhone/Android groups without
  internet should use local Wi-Fi. A phone hotspot with no data plan works fine as that network.
- **iOS background limits.** iOS keeps background *location* running, but suspends Multipeer and
  socket connections when the app is backgrounded. iPhone players in fully offline games should
  keep the app open (screen dimmed). Android keeps everything alive with its foreground service.
- **Firestore rules** have not been run against the emulator test suite yet (add
  `@firebase/rules-unit-testing`).

## Known limitations / next steps

- **Relayed locations are not encrypted.** Mesh relays carry other players' coordinates. They are
  not displayed against the visibility rules, but they are not encrypted either; end-to-end
  encryption of hidden teams' locations is the next privacy step.
- **Remote players in host-coordinated games** need the host to be online. Local players keep
  playing either way.
- **Tags and boundary exits are self-reported** by design, as the spec asks. Host moderation and
  anomaly flags are the backstop.
- **Firestore cost.** At 50 players, location writes are about 20 per second per game. A dedicated
  realtime server would be cheaper at scale; the `Channel` interface makes that a drop-in change.
- **Maps use Mapbox, not Google Maps**, because Google's terms do not permit offline tile storage.
