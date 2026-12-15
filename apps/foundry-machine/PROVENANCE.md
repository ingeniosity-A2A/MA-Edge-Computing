# Provenance

## What this tree is

- Base: `MA-Edge-Computing` at commit `dd71315` ("Add the foundry machine: gated
  intelligence console in one container"), checked out in the worktree
  `/root/MA-Edge-Computing-foundry` from
  <https://github.com/ingeniosity-A2A/MA-Edge-Computing.git>.
- Completed on top of that base: the Rust workspace (`crates/ava-written`,
  `crates/ava-gate`), `PORT` and `/score` in `server.py`, ingest-name
  validation, `console/content-hash.js`, `console/determinism.js`, `verify.sh`,
  `SHA256SUMS`, `MANIFEST.json`, this file.
- Tag: `fm-v1`.

## Where the Rust sources came from

Supplied in the handoff:

- `crates/ava-written/src/lib.rs` - the weighted semantic pointer memory.
- `crates/ava-written/src/main.rs` - the CLI, already corrected for the two
  build defects (`io::Error` mapped into `String`; `out` borrowed by
  `fs::write` instead of moved before `println!`).
- `crates/ava-gate/src/lib.rs` - the SPR evidence gate.

Corrected by this tree, because the handoff still carried them:

- `lib.rs`, `PAIR` ingest: every answer is interned **before** the mutable
  pair-row borrow is taken (fixes E0499).
- `lib.rs`, `best_index`: first strictly-highest index, and made `pub` for the
  CLI. The previous `Iterator::max_by` returned the *last* maximum, so an
  all-zero edited score vector picked the last option and the locality test
  passed in the wrong direction.

Written here, not supplied:

- `Cargo.toml`, `Cargo.lock`, the crate manifests.
- `console/content-hash.js` and `console/determinism.js` - extracted from
  `refactor.js`; hashes are identical on four sample payloads.
- `server.py`: `/score`, `PORT`, ingest-name validation, and the ledger-seq fix.
- `verify.sh`.

Kept from the repository because they were richer than the handoff sketches:

- `console/wire.js` - it already contains the parity guard before emit.
- `console/index.html` - the full console shell, not the minimal stub.

## What was executed (Debian host, 2026-12-15)

Cheap tier, `./verify.sh --no-docker`:

- `cargo test --workspace --locked`: 9/9 (6 `ava-written`, 3 `ava-gate`).
- `ava-written selftest`: PASS.
- `python3 foundry_core.py`: 9/9 checks passed.
- `python3 -m unittest discover -s tests`: 16/16 OK.
- `node --check` on every `console/*.js` and `console/instruments/*/*.js`.
- `sha256sum -c SHA256SUMS`: clean.

Not executed:

- **docker build / docker compose up**: the sandbox Docker daemon's vfs layer
  store is inconsistent. The exact failure was:
  `failed to solve: failed to read dockerfile: stat /var/lib/docker/vfs/dir/yv14yxyv2lszs76djaxvt4mr3: no such file or directory`.
  Alternate daemons on the host time out. No image digest exists.
- **browser render**: the console JS is parse-checked, not rendered.

## Hash scheme

`SHA256SUMS` covers every payload file in the tree **except** `SHA256SUMS` and
`MANIFEST.json`. `MANIFEST.json.tree_sha256` is the SHA-256 of `SHA256SUMS`.

```bash
sha256sum -c SHA256SUMS
sha256sum SHA256SUMS   # must equal MANIFEST.json.tree_sha256
```

The manifest records the parent revision, not the commit that contains it: a
file cannot contain its own commit hash without a circular definition. The tag
annotation records the tree hash instead.

## Known limits

- The Dockerfile was not built. It keeps the container as root because the
  compose bind mounts are host-owned; a non-root user cannot write them without
  a host-side chown.
- The four corrections are verified by the crate tests and the server suite,
  but no claim is made that this tree is byte-identical to the deleted image.

## fm-v2 (bridge and scanner)

- Added `console/bridge.js`: same-origin only; one hidden iframe per mode;
  `lab:pause` / `lab:play` on swap; `ready` handshake; seek broadcast; verdict
  routing to the ledger and scratch gate. The bridge never auto-accepts.
- Instruments adopt the pause/play/ready protocol. HALCYON and spatial hash seed
  their state RNG from `?seed=N`; HALCYON and spatial-hash emit verdicts.
- `console/instruments/scanner/` reads the latest Lane R `refactor` job from the
  console ledger snapshot (fallback `/ledger`). Refactor ledger rows carry
  per-leaf digest, reference digest and source index for the risk grid.
- `console/gate.js` `arm()` accepts a payload or a component verdict.
- `console/index.html`: fixed the pre-existing `esc()` syntax error that stopped
  the module from running; added the scanner mode.
- Executed on the local tree (2026-12-15, no Docker): `node --check` on every
  console and instrument script, and a Chromium run of the console served from
  `server.py`. The browser run confirmed the bridge, mode swap/lifecycle,
  HALCYON verdicts and seeded replay, the scratch gate releasing a component
  verdict, and the scanner rendering a real Lane R job with 9 blocks. This is a
  local-tree pass, not a container pass.
- Image `sha256:c0987698...` was built from `fm-v1-built` and is stale until the
  HF Space rebuilds from this tree. See `IMAGE_DIGEST.txt`.
