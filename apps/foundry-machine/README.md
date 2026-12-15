# Foundry Machine

One container: a stdlib Python backend, a Rust written-memory CLI, and a
browser console. Intelligence comes in by stream or upload, is repacked in Lane
R, is held behind a scratch gate until enough of it has actually been reviewed,
and is then written to a mounted volume with a manifest. The written memory can
also be asked directly (`POST /score`). Every input, verdict and output is an
append-only ledger entry.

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

Environment: `BUDGET_BYTES` (default 700000000), `GATE_COVERAGE` (default 0.62),
`PORT` (default 8080), `WRITTEN_MODEL` (path to a built model; enables
`POST /score`), `AVA_WRITTEN_BIN` (default `ava-written`).

Without Docker (CPython 3.12+, Rust, Node for the syntax check):

```bash
python3 server.py            # binds 0.0.0.0:8080 (or $PORT)
python3 foundry_core.py      # parity/doctrine self-test
cargo test --workspace --locked
cargo run --locked -p ava-written -- selftest
python3 -m unittest discover -s tests -v
./verify.sh --no-docker      # all of the above, fail-closed, tier recorded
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
(`contentHash` in `console/content-hash.js`). A repack may rename keys, add
metadata and reorder objects; it may not change a value. A rename that collides
with real content, or a metadata key excluded while it still held content, is a
failure.

## Layout

```
Dockerfile, docker-compose.yml, verify.sh
Cargo.toml, Cargo.lock     Rust workspace
crates/
  ava-written/            written memory: ingest, pack, score, prove
    src/lib.rs            WspBuilder -> WrittenMemory, scoring, best_index
    src/main.rs           CLI: selftest | build | score
  ava-gate/               SPR evidence gate (weak-link cap, fallback, fail-closed)
server.py                 transport, ledger, gate, score, emit (stdlib only)
foundry_core.py           parity/budget/lane invariants + self-test
console/
  index.html              console shell and renderers
  bridge.js               same-origin message bus: pause/play, seek, verdicts
  wire.js                 the assembly: intake -> refactor -> gate -> emit
  gate.js                 scratch-to-reveal
  refactor.js             Lane R repack (imports the parity proof)
  content-hash.js         normalize -> canonical -> digest -> parity
  determinism.js          canonical serialisation, FNV digest, seeded PRNG
  ledger.js, ingest.js, emit.js, transport.js
  oil.js, oil.css, oil-gauge.html, audio.js   oil sight-glass transport
  console.css
  instruments/            snowflake, spatial-hash, scanner, spectral-line, audio-player, calendar
tests/test_machine.py     end-to-end HTTP tests (subprocess, ephemeral port)
```

## Bridge

`console/bridge.js` is the one seam. Every instrument is a same-origin iframe
with its own state. The bridge mounts each mode hidden, sends `lab:pause` and
`lab:play` on swap, sends `{type:"seek", t}` to the active iframe, accepts
`ready`, and routes `verdict` messages into the ledger and scratch gate. A
verdict with disposition `RELEASED` (or `pass`/`clean`) stays pending and arms
the gate; `QUARANTINE`, `SEALED` and `INCINERATE` hold as quarantined. The
bridge never auto-accepts. `?seed=N` is passed to each mounted iframe.

## Instruments

The supplied component sources are used, not reimplemented:

- **Oil sight-glass** (`oil.js` + `oil.css` + `oil-gauge.html`) is the transport.
  Its class is instantiated against a shadow root so its global CSS cannot repaint
  the console. It scrubs a synthesized turbine loop (or an uploaded audio file) and
  reports ledger-relative time to the dial.
- **Snowflake**, **spatial hash**, **spectral line**, **audio player** and
  **calendar** are embedded as same-origin instrument panels. Their demo wrappers
  were generated from the supplied `src/index.html` bodies; `script.js` and
  `style.css` are the supplied files. They pause while hidden and play when
  selected through the bridge.
- **Scanner** (`instruments/scanner/`) reads the latest Lane R `refactor` job
  from the console ledger snapshot (`window.__ledgerSnapshot`), with `/ledger` as
  the fallback. It shows one tile per flattened leaf with per-row parity status
  and source/repacked positions for the selected block. Refactor rows carry a
  digest, reference digest and source index for that view.
- Spatial hash needed the fixes named in `WIRING.md`: `math` -> `Math`,
  `fast.indexOf` -> `Array.indexOf`, a seeded `Calc.rand` (mulberry32), and a
  no-op `CCapture` shim. `lucide` and `three.js` are vendored so the console works
  offline.

## Verification

Executed on this Debian host (2026-12-15) with `./verify.sh --no-docker`:

- `foundry_core.py`: 9/9 parity, corruption, widening, lane, patch, collision,
  meta-clash and budget checks.
- `cargo test --workspace --locked`: 9/9 (6 in `ava-written`, 3 in `ava-gate`).
- `ava-written selftest`: PASS.
- `tests/test_machine.py`: 16/16 end-to-end HTTP tests (console module and root
  served, three traversal shapes refused, unsafe emit/ingest names refused, gate
  threshold, manifest parity, budget refusal and recovery across restart,
  verdict hold, `/score` 503 without a model, `/score` 200 with one, artifact and
  manifest on disk).
- `node --check` on every console module and instrument script.
- browser render (local tree, no Docker): Chromium loaded the console from a
  local server; the bridge mounted the instruments, switched modes, routed
  verdicts to the ledger and scratch gate, replayed HALCYON with the same seed,
  and the scanner rendered the latest Lane R repack job with per-block parity.
- `docker compose config -q`: valid.
- `sha256sum -c SHA256SUMS`: clean.

Not executed here: `docker build`, `docker compose up`, and the container
runtime. The sandbox's Docker daemon cannot create image layers (its vfs layer
store is inconsistent), so the container was not started in this environment
even though the app itself was run and tested directly on the host. The browser
pass above is a **no-docker, local-tree pass, not a container pass**. The Rust
sources are the handoff's, with the confirmed defects corrected; see
`PROVENANCE.md`.

## Deviations from the supplied sources

- `gate.js`: one gate per canvas (`destroy()` + `AbortController`), so a second
  review does not stack pointer listeners.
- `wire.js`: parity guard before emit; chunked base64 for large payloads;
  stream status is surfaced; hold reasons are rendered.
- `server.py`: artifact names must be a leaf (`../` rejected); the budget
  check/reservation is atomic; `/line` returns the post-verdict entry; successful
  `emit` entries are marked `pass` so the budget is genuinely recovered on boot
  (it previously reset); manifests record `parity` and a row count.
- `server.py`: a client-supplied `seq` no longer overrides the ledger sequence in
  `/emit` and quarantine rows (`target=` is recorded instead). Previously every
  such row shared seq 0, so `verdict()` rewrote the wrong rows and boot-time
  budget recovery lost released bytes. Caught by the restart test.
- `Dockerfile`: runs as root. The compose bind mounts are host-owned, and a
  non-root container user cannot write them without a host-side chown.
- `crates/ava-written/src/lib.rs`: the handoff source, with two confirmed
  defects corrected - the `PAIR` row borrow (answers interned first) and
  `best_index` (first strictly-highest, public for the CLI; `max_by` returned
  the last maximum, so an all-zero vector picked the last option and inverted
  the locality test).
- `crates/ava-written/src/main.rs`: supplied already corrected (`io::Error`
  mapped into `String`; `out` borrowed by `fs::write`).
- `crates/ava-gate/src/lib.rs`: the handoff SPR gate (weak-link cap, fallback on
  inconclusive, fail on contradiction) with its three tests.
- Console: the existing richer `wire.js` and `index.html` were kept (the parity
  guard before emit lives in `wire.js`); `content-hash.js` and `determinism.js`
  were extracted from `refactor.js` with identical hashes on four sample
  payloads.
- Bridge and instruments (fm-v2): new `console/bridge.js` seam; pause/play and
  ready handshake in all instruments; HALCYON and spatial-hash seeded from
  `?seed=N`; HALCYON/spatial-hash verdicts routed to the ledger and gate;
  `gate.js` `arm()` serves payloads and component verdicts; scanner added under
  `console/instruments/scanner/`; `refactor.js` records per-row parity evidence
  for the scanner. See the verification note for the local browser pass.
- Instruments: wrapper pages, the spatial-hash shims above, and vendored
  `lucide.min.js` / `three.min.js`.
