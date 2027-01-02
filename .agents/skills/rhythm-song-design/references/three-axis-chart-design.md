# Three-Axis 4×4 Chart Design Reference

Panel indices on the 4×4 grid (left hand = cols `0..1`, right hand = cols `2..3`):

```text
 0  1 |  2  3
 4  5 |  6  7
 8  9 | 10 11
12 13 | 14 15
```

## Axis 1 — The 7 Per-Song Focus Archetypes

| Focus ID | Label | Signature Physical Mechanics | Preferred 4P Quads | Ideal Music Types |
| :--- | :--- | :--- | :--- | :--- |
| `flower_symmetry` | `FLOWER SYM` | Mirror 2P (`[5,6]`, `[4,7]`), rotating flower-diamond (`[1,6]→[2,5]→[9,14]→[10,13]`) | `center_square`, `bloom` | Classic arcade J-pop, anime classics, Enka drama |
| `slide_bloom` | `SLIDE BLOOM` | Orthogonal Manhattan-1 slides (`SLIDE_MOTIFS`), 4-quadrant expanding blooms | `bloom`, `center_square` | Emotional pop, waltzes, soaring choruses |
| `stream_xcross` | `STREAM X-CROSS` | Fast single cascades + opposite-corner X-crosses (`[5,10]`, `[6,9]`, `[0,15]`) | `full_row`, `four_corners` | High-BPM anime OP, trance, speedcore |
| `chord_anthem` | `CHORD ANTHEM` | Heavy `sym2p`, `triple_2l1r`, `triple_1l2r`, big 4P anthem hits | `four_corners`, `center_square`, `full_row` | Heroic rock, dramatic anthems, brass hooks |
| `groove_mixphrase` | `GROOVE MIX` | One-hand `LH2P`/`RH2P` + 2-bar Mixed Phrases (`混フレ`: one hand anchors while other walks) | `center_square`, `full_row` | Funk, disco, offbeat pop, hip-hop groove |
| `vertical_stomp` | `VERT STOMP` | Vertical same-column 2P (`[0,4]`, `[3,7]`) + pillar quads (`[0,4,3,7]`) | `pillars`, `full_row` | Hard rock, ska stomps, heavy bass drive |
| `vocal_lyrical` | `VOCAL LYRICAL` | Expressive diagonal/leaping single staircases (`Manhattan ≥ 2`) + sparse clean `sym2p` | `center_square` (rare) | Ballads, lullabies, vocal-centric tracks |

## Axis 2 — The 7 Adaptive Structural Arcs

| Arc ID | Label | Musical Shape | Opening Policy | Chart Intensity Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `classic_wave` | `WAVE` | Calm intro → verse → chorus → breather → final chorus | Ease-in (`openingHeat < 0.5`) | Clear dip during breather, peak on choruses |
| `hot_open` | `HOT OPEN` | Starts immediately at hook/chorus energy | **Full complexity on `EXT`**; short 4–5s ease-in on `BSC`/`ADV` | Strong bar-0 chords on `EXT`, brief mid dip |
| `plateau` | `PLATEAU` | Sustained high energy throughout | Hot or quick ramp | Low density CV (`≤ 0.25`); create variety by rotating **shape families**, not density |
| `slow_burn` | `SLOW BURN` | Monotonic crescendo from sparse opening to huge finale | Gentle ease-in | Last third `≥ 1.4×` first third; no artificial mid-song dip |
| `multi_peak` | `MULTI-PEAK` | 3+ distinct drop/chorus peaks with breathers | Follows measured `openingHeat` | `≥ 3` local density maxima matching drops |
| `through_composed` | `FREEFORM` | Non-repeating / tempo-shifting / low-confidence (`< 0.35`) | Follows measured `openingHeat` | Track raw local onset density directly (`arcStrength = 0` when gated) |
| `gentle_flat` | `GENTLE` | Quiet lullaby/ambient energy throughout | Gentle | Zero 4P quads; chord share `≤ 15%` even on `EXT`; intensity capped (`≤ 0.55`) |

## Axis 3 — Invisible Step-by-Step Entry Methods (`BSC`)

Design starter tracks in ascending order so players absorb every mechanic naturally **without UI lesson labels**:

| Stage | Target `BSC` | Method ID | Physical Feel Taught Organically |
| :--- | :--- | :--- | :--- |
| 1 | `LV.01` | `center_timing` | Spacious single notes in center box `[5,6,9,10]` → learns 533ms Shutter timing lock |
| 2 | `LV.02` | `orthogonal_slides` | Smooth adjacent 1-finger glides (`0→1→2→3`, `0→4→8→12`) → learns finger flow |
| 3 | `LV.03` | `mirror_pairs` | Calm singles blooming into symmetric 2P (`[5,6]`, `[4,7]`) → learns two-hand timing |
| 4 | `LV.04` | `alternating_hands` | Left-hand `LH2P` answered by right-hand `RH2P` → learns independent hand phrasing |
| 5 | `LV.05` | `vertical_diagonal` | Vertical stomps (`[0,4]`, `[3,7]`) + diagonal stairs → learns cross-row sight-reading |
| 6 | `LV.05` | `xcross_groove` | Opposite-corner X-crosses (`[5,10]`, `[6,9]`) + offbeat bounce → learns syncopation |
| 7 | `LV.06` | `triples_quads_flow` | Combines prior skills + introduces 3P triples & finale 4P quads → ready for `ADV`/`EXT` |

## Difficulty Ceilings & Motif Rules

- **Tier Ramp Hysteresis**: First event initializes directly from effective intensity (supports hot-open `EXT`); subsequent tier changes step at most `+1` tier per 2 bars and `-1` tier per 1 bar (`±0.03` hysteresis).
- **Mini-Phrase Development**: Within each section, develop 2-bar mini-phrases as `A (identity) → A' (flipH/flipV) → B (rotated) → C (rot180)`.
- **Recurring Section Recall**: On occurrence `≥ 2` of a recurring chorus cluster, recall occurrence 1's motif family under a fresh hand-safe symmetry transform (`flipH`/`flipV`/`rot180`) so the chorus feels familiar yet never identical.
- **Ergonomic Symmetry Transforms**: Only `identity`, `flipH`, `flipV`, and `rot180` are guaranteed to preserve the Two-Hand iPad Rule (`≤ 2` left + `≤ 2` right). Never use 90° rotation on arbitrary chords without re-checking `isErgonomic()`.
