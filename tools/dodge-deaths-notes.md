# Auto-dodge deaths: what the frames say (Dec 11, 01:56 IST)

Recorded on the live play page, auto-aim + auto-dodge on, fresh page load.
Sampling: every 100 ms from an injected script (main world): ship x/y, lives,
health, and every `blue_laser`, `meteor` and `ship` within 450 px with distance
and offset from the ship. `laser` entries are the player's own shots, not threats.

Run sampled: 127.4 s, 7 lives lost (8th after sampling ended). All seven deaths
were enemy fire (`blue_laser`). No meteor and no ship ram.

| # | t (s) | ship pos | ship moving? | bullet before impact |
|---|-------|----------|--------------|----------------------|
| 1 | 33.5 | 634,349 | no, 700 ms | 384 -> 168 px at (168,-2), from the right |
| 2 | 39.3 | 282,853 | yes, down-left | 188 -> 67 px at (-8,-66), upper left, moved into it |
| 3 | 60.5 | 209,816 | barely | 155 -> 60 px at (35,-48), lower right |
| 4 | 65.4 | 371,531 | drifting down | 275 -> 90 px at (90,-6), from the right |
| 5 | 70.2 | 302,537 | no | 286 -> 53 px at (53,6), from the right |
| 6 | 85.6 | 601,523 | no, 700 ms | 347 -> 206 -> 98 px at (98,-5), from the right |
| 7 | 89.8 | 352,521 | yes | 118 px at (117,-9), from the right |

Pattern: horizontal fire from the right at the ship's own altitude, ~750 px/s,
about 0.4 s of warning. Three of seven the ship did not move at all in the last
700 ms. The dodge is not stepping out of the stream.

# Second bug: assists go inert on a second run in the same page load
Same page, run after the first ended: score 0 over 146 s, zero kills, three
distinct ship positions in 426 samples (960,540 -> 100,300 -> parked), all lives
lost at spawn, `GGDodge._peek()` reporting on with no key held. Reload fixed it
(score 420 in 20 s, 138 distinct positions). Both scripts keep state from the
previous scene and never re-acquire it.

# Next instrumentation (not yet done)
Log the dodge's own decision each tick during a run: ax, ay, the danger weight
and perpendicular direction per threat, and which keys it holds. That separates
"decides to press nothing" from "presses keys the ship does not answer" - the
ship has acceleration and air density, so a 60 ms burst may move it too little.

# Fixes and verification (Dec 11, 13:50 IST)

auto-dodge v4: enemy fire gets a committed step square across its line (vertical
for the flat fire), triggered at 130 px / 1 s of warning, held 380 ms. Both scripts
also stopped latching on `__asteroid_result`, which stays set after a finished run
and left them inert for every later run in the same tab.

Five consecutive games, one tab, one page load (100 ms sampling, 8 lives):

| run | dodge | time | score | deaths sampled |
|-----|-------|------|-------|----------------|
| 1 | off | 79.1 s | 1,810 | 7 |
| 2 | on  | >107 s (sampler capped) | 2,970 | - |
| 3 | on  | 156.9 s | 3,830 | 7 |
| 4 | off | 79.0 s | 1,820 | 7 |
| 5 | on  | 136.4 s | 3,300 | 7 |

About 1.85x time and 2x score for the same 8 lives. Kills were not captured on
these runs (the page's run-stats panel did not write); score stands in at $10 a
ship. All deaths in the 156.9 s run were still enemy fire, but the ship was moving
across the whole field, and deaths came at 27, 32, 59, 82, 89, 135, 141 s.
