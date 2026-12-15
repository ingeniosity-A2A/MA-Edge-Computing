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
- Tag: `fm-v1-rc1` - a release candidate, not the deleted original.

## Supplied vs reconstructed

Used as the contract, supplied in the handoff:

- `crates/ava-written/src/main.rs` (the corrected CLI, verbatim).
- `tests/test_machine.py` (the fail-closed suite; one artifact-on-disk test
  added at the end).
- `server.py`: `PORT` override, `/score` shape, 503 without a model.
- The role of `console/determinism.js` and `console/content-hash.js`.

**Reconstructed - new code, not recovered from the deleted image:**

- `crates/ava-written/src/lib.rs`: `WspBuilder`, `WrittenMemory`, scoring,
  `best_index`, `margin`, `table_verdict`, `collision_stats`, `validate`, and
  the crate tests. The public contract is pinned by the supplied `main.rs`; the
  internals are this tree's own.
- `crates/ava-gate/src/lib.rs`: the coverage gate and its threshold tests.
- `Cargo.toml`, `Cargo.lock`, the crate manifests.

Kept from the repository because they were richer than the handoff sketches:

- `console/wire.js` - it already contains the parity guard before emit.
- `console/index.html` - the full console shell, not the minimal stub.
- `console/refactor.js` layout - the hash logic moved to `content-hash.js`;
  outputs are identical on four sample payloads.

## What was executed (Debian host, 2026-12-15)

Cheap tier, `./verify.sh --no-docker`:

- `cargo test --workspace --locked`: 10/10 (7 `ava-written`, 3 `ava-gate`).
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

The manifest records the base revision, not the commit that contains it: a file
cannot contain its own commit hash without a circular definition. The tag
annotation records the tree hash instead.

## Known limits

- The Rust crate is a reconstruction with tests, not a byte-identical recovery.
  Anything that claims to be the original image can only be compared by digest to
  an image that no longer exists.
- The Dockerfile was not built. Its non-root variant was rejected because the
  compose bind mounts are host-owned; see the README's deviations.
