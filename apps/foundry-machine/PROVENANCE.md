# Provenance

## What this tree is

- Base: `MA-Edge-Computing` at commit `dd71315` ("Add the foundry machine: gated
  intelligence console in one container"), checked out in the worktree
  `/root/MA-Edge-Computing-foundry` from
  <https://github.com/ingeniosity-A2A/MA-Edge-Computing.git>.
- Additions on top of the base: `verify.sh`, `SHA256SUMS`, `MANIFEST.json`, this file.
- It is the foundry machine **Python application** as shipped in that commit. It is
  **not** the `fm-v1` tree described in the handoff.

## What is absent (and why this is not fm-v1)

The handoff describes a tree containing a Rust workspace and an extended server.
The following do not exist in this checkout, and the full Rust sources exist
nowhere in this environment (checked the filesystem and the repository history):

- `Cargo.toml`, `Cargo.lock`
- `crates/ava-written/` (`lib.rs` beyond the two quoted snippets, `main.rs`)
- `crates/ava-gate/`
- `console/determinism.js`, `console/content-hash.js`
- the `/score` endpoint and `WRITTEN_MODEL` handling in `server.py`

No canonical source was reconstructed here. Writing a plausible `lib.rs` would
produce exactly the "plausible but broken" artifact the handoff warns against.

## What was executed (Debian host, 2026-12-15)

Cheap tier, `./verify.sh --no-docker`:

- `python3 foundry_core.py` - 9/9 checks passed.
- `python3 -m unittest discover -s tests` - 8/8 tests OK.
- `node --check` on every `console/*.js` and `console/instruments/*/*.js` - clean.
- `docker compose config -q` - valid.
- `sha256sum -c SHA256SUMS` - clean.

Not executed:

- **cargo**: no `Cargo.toml` in this tree.
- **docker build / docker smoke**: the sandbox Docker daemon's vfs layer store is
  inconsistent. The exact failure was:
  `failed to solve: failed to read dockerfile: stat /var/lib/docker/vfs/dir/yv14yxyv2lszs76djaxvt4mr3: no such file or directory`.
  Alternate daemons on the host time out.

## Hash scheme

`SHA256SUMS` covers every file in the tree **except** `SHA256SUMS` and
`MANIFEST.json`. `MANIFEST.json.tree_sha256` is the SHA-256 of `SHA256SUMS`.

```bash
sha256sum -c SHA256SUMS
sha256sum SHA256SUMS   # must equal MANIFEST.json.tree_sha256
```

The manifest records the base revision, not the commit that contains it: a file
cannot contain its own commit hash without a circular definition. The tag
annotation records the tree hash instead.

## Reproduce

```bash
git clone https://github.com/ingeniosity-A2A/MA-Edge-Computing.git
cd MA-Edge-Computing/apps/foundry-machine
git checkout dd71315
# apply this tree, then:
sha256sum -c SHA256SUMS
./verify.sh --no-docker
```
