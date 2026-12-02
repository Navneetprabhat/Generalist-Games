# Replay file format (gg-replay/1)

A replay is a single self-contained JSON file: the frames of a recorded game
run plus the decision log, in one document. Bot runs and human runs use the
same format, so any recording doubles as a small dataset: it can be posted on
Kaggle as-is, and loaded back on a replay page ("Load replay file") to watch
it again.

## Top-level fields

| field | type | meaning |
|---|---|---|
| `format` | string | Always `"gg-replay/1"`. |
| `game` | string | Game name, e.g. `"Asteroid Capitalist"`. |
| `title` | string | Optional human-readable run title. |
| `recorded` | string | Recording date, `YYYY-MM-DD`. |
| `fps` | number | Nominal capture rate in frames per second (usually 10). Frame timing is authoritative: see `frames` below. |
| `hp_label` | string | What the `hp` log field means for this game (e.g. `"lives"`, `"battery"`, `"core hp"`). |
| `result` | object | End-of-run summary. Keys vary by game (e.g. `score`, `kills`, `duration_s`, `victory`, `tiles_dug`). |
| `log` | array | One entry per decision tick (see below). |
| `frames` | array | One JPEG data URL per captured frame, in time order. |

## `log` entries

One object per decision the agent made, in time order:

| field | type | meaning |
|---|---|---|
| `t` | number | Seconds since run start. |
| `score` | number | Score at that moment (meaning is game-specific; may be a resource such as iron). |
| `hp` | number | Remaining health/lives at that moment; see `hp_label`. |
| `action` | string | Plain-language decision, e.g. `"dodge bullets"`, `"dig mountain (133px, loot 13)"`. |

Extra keys may appear per game (e.g. `enemies`, `bullets`, `energy`); readers
should ignore keys they do not know.

## `frames` entries

Each frame is either a JPEG-encoded screenshot as a `data:image/jpeg;base64,...`
URL (older files, spaced at `fps`), or an object `{ t, img }` where `t` is the
seconds since run start when the frame was captured and `img` is the JPEG data
URL. Timed frames are authoritative: a browser tab that throttles
`requestAnimationFrame` captures fewer frames than `fps`, so always play by
`t` when it is present. Decode in order for the animation:

```python
import json, base64, io
from PIL import Image

run = json.load(open('asteroid-capitalist-run-2.json'))

def frame_img(f):
    src = f['img'] if isinstance(f, dict) else f
    return Image.open(io.BytesIO(base64.b64decode(src.split(',', 1)[1])))

frames = [frame_img(f) for f in run['frames']]
# real per-frame timing when the file carries timestamps, else uniform fps
if isinstance(run['frames'][0], dict) and 't' in run['frames'][0]:
    ts = [f['t'] for f in run['frames']]
    durations = [max(20, round((ts[i + 1] - ts[i]) * 1000)) for i in range(len(ts) - 1)]
    durations.append(durations[-1])
else:
    durations = int(1000 / run['fps'])
frames[0].save('run.gif', save_all=True, append_images=frames[1:],
               duration=durations, loop=0)
```

## Recording your own runs

The replay format is game-agnostic: anything that can capture frames at a
steady rate and log timestamped decisions can produce it. Bot-run recordings
on this site are made by a small in-page recorder that screenshots the game
canvas inside a `requestAnimationFrame` callback (the WebGL buffer is only
valid there) and appends one log entry per policy tick.

## Versioning

`gg-replay/1` is the first version. Loaders on this site also accept files
without the `format` field (they are treated as `gg-replay/1`).
