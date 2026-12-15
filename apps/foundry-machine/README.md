# Foundry Machine

One container: a stdlib Python backend plus a browser console. Intelligence comes
in by stream or upload, is repacked in Lane R, is held behind a scratch gate until
enough of it has actually been reviewed, and is then written to a mounted volume
with a manifest. Every input, verdict and output is an append-only ledger entry.

## Run

```bash
cd apps/foundry-machine
docker compose up --build
```

Then open <http://localhost:8080>. Drop a JSON/JSONL file on the intake panel,
scratch the plate over the artifact until coverage crosses 62%, and the released
file appears in `foundry/artifacts/` next to its `.manifest.json`.

The four mounts under `foundry/` are the machine's state:

| Mount | Role |
|---|---|
| `foundry/inbox` | read-only intake |
| `foundry/artifacts` | released files + manifests |
| `foundry/quarantine` | held files (verdict or budget) |
| `foundry/ledger` | `master.jsonl`, replayed on boot |

Environment: `BUDGET_BYTES` (default 700000000), `GATE_COVERAGE` (default 0.62).

Without Docker (no dependencies beyond CPython 3.12+):

```bash
python3 server.py            # binds 0.0.0.0:8080
python3 foundry_core.py      # parity/doctrine self-test
python3 -m unittest discover -s tests -v
```

## The gate

The plate is an opaque layer on a canvas. Pointer movement erases it with
`destination-out`; coverage is the fraction of sampled pixels actually cleared.
Below the threshold the artifact stays quarantined. The same removal primitive
as `sim.melt()` and laser ablation: controlled subtraction, and the release is
earned by work, not by intent.

The client sends coverage to `POST /gate`; the server records the verdict on the
target ledger entry. `POST /emit` is the second lock: it refuses anything whose
verdict is not `pass`, and refuses anything that would exceed the byte budget.
Refusals are written to quarantine and recorded, never silently dropped.

The console also refuses to release a repack whose **parity proof** fails
(`contentHash` in `console/refactor.js`). A repack may rename keys, add metadata
and reorder objects; it may not change a value. A rename that collides with real
content, or a metadata key excluded while it still held content, is a failure.

## Layout

```
Dockerfile, docker-compose.yml
server.py                 transport, ledger, gate, emit (stdlib only)
foundry_core.py           parity/budget/lane invariants + self-test
console/
  index.html              console shell and renderers
  wire.js                 the assembly: intake -> refactor -> gate -> emit
  gate.js                 scratch-to-reveal
  refactor.js             Lane R repack + contentHash parity proof
  ledger.js, ingest.js, emit.js, transport.js
  oil.js, oil.css, oil-gauge.html, audio.js   oil sight-glass transport
  console.css
  instruments/            snowflake, spatial-hash, spectral-line, audio-player, calendar
tests/test_machine.py     in-process end-to-end HTTP tests
```

## Instruments

The six supplied component sources are used, not reimplemented:

- **Oil sight-glass** (`oil.js` + `oil.css` + `oil-gauge.html`) is the transport.
  Its class is instantiated against a shadow root so its global CSS cannot repaint
  the console. It scrubs a synthesized turbine loop (or an uploaded audio file) and
  reports ledger-relative time to the dial.
- **Snowflake**, **spatial hash**, **spectral line**, **audio player** and
  **calendar** are embedded as same-origin instrument panels. Their demo wrappers
  were generated from the supplied `src/index.html` bodies; `script.js` and
  `style.css` are the supplied files.
- Spatial hash needed the fixes named in `WIRING.md`: `math` -> `Math`,
  `fast.indexOf` -> `Array.indexOf`, a seeded `Calc.rand` (mulberry32), and a
  no-op `CCapture` shim. `lucide` and `three.js` are vendored so the console works
  offline.

## Verification

Executed here:

- `foundry_core.py`: 9/9 parity, corruption, widening, lane, patch, collision,
  meta-clash and budget checks.
- `tests/test_machine.py`: 8/8 end-to-end HTTP tests (console served, traversal
  refused, gate threshold, artifact + manifest, budget refusal, verdict hold,
  name validation, budget recovery on boot).
- `node --check` on every console module and instrument script.
- Static serving of the console, oil assets and all instrument files (200s),
  path traversal (404), SSE delivery, and ledger replay.

Not executed here: `docker compose up` and a real browser. The sandbox's Docker
daemon cannot create image layers (its vfs layer store is inconsistent), so the
container was not started in this environment even though the app itself was run
and tested directly on the host. The console JS is parse-checked but was not
rendered in a browser.

## Deviations from the supplied sources

- `gate.js`: one gate per canvas (`destroy()` + `AbortController`), so a second
  review does not stack pointer listeners.
- `wire.js`: parity guard before emit; chunked base64 for large payloads;
  stream status is surfaced; hold reasons are rendered.
- `server.py`: artifact names must be a leaf (`../` rejected); the budget
  check/reservation is atomic; `/line` returns the post-verdict entry; successful
  `emit` entries are marked `pass` so the budget is genuinely recovered on boot
  (it previously reset); manifests record `parity` and a row count.
- Instruments: wrapper pages, the spatial-hash shims above, and vendored
  `lucide.min.js` / `three.min.js`.
