# Gameplay-First Song Composition Blueprint

## 1. Composing Audio That Feels Great to Tap
- **Transient Clarity**: Give kicks (55–150Hz pitch drop), snares (snappy HP noise + 180Hz body), and melodic attacks sharp leading edges (`2–8ms` attack) so players hear an exact impact moment matching the golden `PERFECT` Shutter lock.
- **Separate Frequency Roles**: Keep bass (`< 200Hz`), chords/vocals (`200–2500Hz`), and hi-hats/percussion (`> 2500Hz`) cleanly separated so 3-band onset detection classifies `low`, `mid`, and `high` hits accurately.
- **Full-Length Multi-Section Structure (~2:00–2:30)**:
  - Standard full arc: `Intro (4–8 bars) → Verse 1 → Pre-Chorus → Chorus 1 → Verse 2 → Bridge / Instrumental Solo → Final Chorus (octave lift / extra harmony) → Outro`.
  - Vary arrangement layers across sections (strip drums/bass in intros & bridges; add counter-melodies, crash cymbals, and fuller chord voicings in choruses) so the chart intensity rises and breathes naturally with the music.
- **Peak Mastering**: Stereo pan lead/chords subtly, apply light stereo reverb to orchestral/Enka/ballad tracks, soft-clip transients, and normalize to `-1.0 dBFS`.

## 2. Genre & Cultural Arrangement Recipes
- **Ballad / Lullaby (80–92 BPM, 4/4)**: Piano + celesta/music-box intro → warm cello + lush bowed strings in chorus → `vocal_lyrical` / `gentle_flat` or `slow_burn`.
- **Studio Ghibli-Style Waltz (108–120 BPM, 3/4)**: Oom-pah-pah pizzicato bass + accordion/piano on beats 2–3, airy flute/celesta melody, sweeping string harmonies → `slide_bloom` / `classic_wave`.
- **Japanese Enka (86–98 BPM, 4/4)**: *Miyako-bushi* pentatonic (`1 – b2 – 4 – 5 – b6`), crisp plucked shamisen, breathy shakuhachi with expressive vibrato/pitch-bends, deep taiko accents, dramatic brass/string swells → `flower_symmetry` or `chord_anthem` / `classic_wave`.
- **Comic Family / Office Ska-Pop (124–140 BPM, 4/4)**: Distinct musical storytelling (sneaky pizzicato/marimba verses, sudden brass stabs, alarm-bell/office-clock rhythmic hooks, choppy upbeat guitar skank) → `groove_mixphrase` or `vertical_stomp`.
- **Cantopop 80s Disco-Funk Comedy (120–128 BPM, 4/4)**: Bouncy octave slap bass, bright synth-brass stabs, cowbell & handclaps on 2 & 4, call-and-response vocal hooks → `groove_mixphrase` / `hot_open`.
- **High-Energy Japan Anime OP (160–178 BPM, 4/4)**: Driving 8th-note bass, power-chord guitars, soaring octave synth lead, double-kick pre-chorus rush, emotional half-time piano bridge before an explosive final chorus → `stream_xcross` or `chord_anthem` / `hot_open` or `classic_wave`.

## 3. Audition-First Production Workflow (Never Pollute the Game Early)
1. **Generate in Local Scratch First**: Build audio + synced lyrics + self-contained HTML Listening Studio strictly inside `<Artifact Directory>/scratch/` (zero edits to `src/` or `public/`).
2. **Provide Dual Mixes + Studio Prompts**:
   - **Instrumental + Expressive Lead** (clean musical audition).
   - **Vocal Demo Mix** (offline TTS voices like macOS `Meijia` `zh_TW`, `Sinji` `zh_HK`, `Kyoko` `ja_JP` rhythmically aligned to lyric timestamps so phrasing & comedy timing can be heard immediately).
   - **Ready-to-Paste AI Vocal Studio Prompts** (structured `[Verse]`/`[Chorus]` lyrics + BPM/key/genre tags for Suno/Udio/Lyria if the user wants lifelike human singing vocals later).
3. **Promote Only Approved Tracks**: After user audition and sign-off, integrate approved original songs into the game, run full test & security verification, and publish as a tagged **GitHub Release**.
