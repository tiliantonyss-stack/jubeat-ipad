---
name: rhythm-song-design
description: >-
  Guides the end-to-end design of original songs and 4x4 rhythm-game beatmaps
  (Konami jubeat style). Use when composing new gameplay music, designing
  starter/entry-level skill-teaching charts, tuning song pattern styles or
  energy arcs, fixing repetitive loops, or auditing chart playability and sync.
---

# Rhythm-Game Song & Pattern Design

Use this workflow whenever designing a new song, tuning a bundled track profile,
or crafting Entry (`BSC`), `ADV`, and `EXT` charts for a 4×4 touch rhythm game.

## Core Design Principles

1. **Acoustic Timing Is Sacred**: Lock every note to a real musical transient
   (`±12ms` of kick/snare/melody attack). Never quantize away real audio timing
   to force a rigid grid.
2. **Every Song Has a Unique Physical Identity (Axis 1)**: Differentiate songs
   by hand mechanic (*Focus Archetype*), not just speed (BPM).
3. **Follow the Song's Real Energy Curve (Axis 2)**: Never force every track
   into an intro → verse → chorus → bridge template. Match the chart curve to
   the song's true structural arc (hot-open tracks open strong on `EXT`;
   plateaus vary *shapes*, not density; gentle ballads stay lyrical).
4. **Invisible Entry-Level Teaching (Axis 3)**: Starter songs teach players step
   by step purely through **gameplay feel** on Entry (`BSC`) — one distinct
   physical skill per song, with **no classroom labels** (`LESSON 1`, etc.).
5. **Audition First & Zero-Copyright Hygiene**: Always let the user listen to
   newly created original songs in a local scratch preview before adding them to
   the game. Never commit copyrighted media or private certificates.

## Step-by-Step Design Procedure

### Step 1 — Define the Song's Gameplay Role
Before writing audio or notes, lock in a 5-field **Song Design Card**:
- **Target Level Spread**: e.g., `BSC LV.01–06`, `ADV LV.04–08`, `EXT LV.07–10`.
- **Invisible Entry Method (`BSC`)**: Pick one core skill from the 7-stage
  progression in [three-axis-chart-design.md](./references/three-axis-chart-design.md).
- **Focus Archetype (Axis 1)**: Pick 1 of the 7 Konami *jubeat* focus profiles.
- **Structural Arc (Axis 2)**: Pick 1 of the 7 arc archetypes (and section plan).
- **Audio & Lyric Brief**: Genre, BPM/meter, duration (`~2:00–2:30` for full
  tracks), language/lyrics theme, and signature instrumentation.

### Step 2 — Compose or Analyze Audio for Tap Feel
Consult [song-composition-blueprint.md](./references/song-composition-blueprint.md)
for genre arrangements and acoustic rules:
- Ensure crisp, distinct transient attacks (kick, snare, melody onset) so notes
  feel unmistakably connected to the sound.
- Build genuine section contrast (energy, instrumentation, density) that matches
  the chosen Arc rather than flat repetition.
- For original songs with lyrics, produce a local **Listening Studio** preview
  (Instrumental + Vocal Demo + synced lyrics + optional Suno/Udio/Lyria studio
  prompts) inside scratch space and wait for user approval before integrating.

### Step 3 — Choreograph `BSC`, `ADV`, and `EXT`
Apply the full tables in [three-axis-chart-design.md](./references/three-axis-chart-design.md):
- **`BSC` (Entry)**: Teach the song's chosen physical skill organically; `≥ 85%`
  singles (or focused method drills), zero 3P/4P chords, `sym2p` only unless
  specifically introducing 1H pairs at later starter stages.
- **`ADV`**: `50–85%` singles; introduce `LH2P`/`RH2P`, X-crosses, ergonomic 3P
  triples, and at most 2 drop quads + finale.
- **`EXT`**: `35–70%` singles; full Focus vocabulary, 2-bar Mixed Phrases
  (`混フレ`), `≥ 3` distinct 4P quads, and full opening intensity when
  `openingHeat ≥ 0.8`.

### Step 4 — Enforce Mandatory Hard Invariants
Every generated or hand-authored chart MUST pass all invariants:
- **Two-Hand iPad Ergonomic Rule**: Every simultaneous chord has `≤ 2` panels in
  columns `0..1` (left hand) AND `≤ 2` panels in columns `2..3` (right hand).
- **Anti-Loop (`LoopGuard`)**: `maxChordIdenticalRun ≤ 1`,
  `maxIdenticalRun ≤ 2`, and `maxPingPongCycles ≤ 1` (zero `A → B → A → B`
  ping-pong traps such as `[5,6] ↔ [4,7]`).
- **4-Quadrant Spread & Motif Development**: Choruses span all 4 quadrants;
  2-bar mini-phrases develop as `A → A' (flipH/flipV) → B → C (rot180)`;
  recurring sections recall prior motif families under a fresh symmetry.
- **100% Determinism**: Seeded PRNG only (never `Math.random()`).

### Step 5 — Validate Before Shipping
1. Run `npm test && npm run build` and verify ergonomics, loopiness, focus
   histogram dominance, arc shape, and `±12ms` onset accuracy.
2. Verify zero copyrighted audio/video or cert files are tracked in git.
3. Bump app version & Service Worker cache, verify CI/Pages deploy, and archive
   a **GitHub Release & Git Tag** (`vX.Y.Z`) on every release.
