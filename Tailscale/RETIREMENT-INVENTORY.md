# Tailscale integration inventory and branch retirement

**Updated:** 2026-12-19  
**Scope:** MA-Edge-Computing main branch and requested legacy branches.

## Current implementation inventory

The Tailscale implementation is distributed across established paths. The root `Tailscale/` directory is the navigation and architecture boundary; it does not duplicate implementation files.

- `ops/network/vps-install-tailscale.sh` — Ubuntu package/service bootstrap; does not authenticate, advertise routes, enable forwarding, or open ports.
- `ops/network/edge-preflight.sh` — edge network diagnostics.
- `ops/network/tsbot/` — host-only VPS watchdog/operator. Its command allowlist excludes login, logout, up/down, Serve, Funnel, and policy mutation.
- `ops/network/tsgrant/` — separate human-approved policy editor with validation, ETag/If-Match, snapshots, and lockout guard.
- `ops/network/tailnet-policy.live.hujson` — dated live-policy snapshot (2026-12-01), not a live read.
- `ops/network/tailnet-policy.hujson` — proposed policy; not the live policy.
- `ops/network/TAILNET-STATE.md` — records the distinction between policy files and historical device state.
- `ops/network/rustunnel/` — optional application-layer transport, not a VPN replacement.
- `crates/rho-tailscale/` — Rust experiment; current source describes a placeholder listener, not a verified production Tailscale transport.

## Branch retirement decisions

The following are retirement decisions, not preservation requests. Unique commits or files do not establish project health, current relevance, or functionality.

| Branch | Prior comparison | Evidence / status | Decision |
|---|---:|---|---|
| `dialer/container-apk-build` | 1 commit ahead | Dialer was not functional; unique Dockerfile and build script are not approved active deliverables. | Retire branch and stale implementation. |
| `feature/novadial-ava007-rotary` | 2 commits ahead | Rotary implementation was not working; unique UI and integration files are not approved active deliverables. | Retire branch and stale implementation. |
| `s26ultra/geniex-chat-android-ref` | 1 commit ahead | GenieX is paused pending completion and architectural fit review. Unique docs and modified `S26ULTRA` marker do not justify keeping this stale branch active. | Retire stale reference branch; defer GenieX evaluation. |
| `air-ava007-migration` | 0 commits ahead | No unique commits at comparison time. | Retire. |
| `feat/s26ultra-tailsocks-edge` | 0 commits ahead | No unique commits at comparison time. | Retire. |

### GenieX re-entry gate

GenieX remains paused until these platform foundations are complete:

1. Cybernetic Ava-007
2. GSAP Coder
3. Rev.Ike
4. Core Memory
5. Exoskeleton
6. A2A communication network

Only then should GenieX be re-evaluated for architectural fit and current utility. Its former branch is not an active development track.

## Current development priority

The active platform focus is the six foundations listed above. Repository retention is based on current architectural relevance, demonstrated functionality, and evidence—not age, historical effort, or unique files alone.

## Execution status and limitations

- This inventory records the approved retirement decisions on `main`.
- Branch deletion is a separate Git ref operation. The connected GitHub integration in this session does not expose a branch-delete action; therefore no branch deletion is claimed here.
- No unique Dialer, Rotary, or GenieX content is being promoted into active mainline implementation by this inventory update.
- No live Tailscale host or tailnet policy changes are claimed.
- The Tailscale implementation inventory above identifies repository paths; it does not assert that services are currently deployed or healthy.

## KICE retirement

- KICE is retired as an active intelligence-curation/coupling architecture.
- The `kinetic-ava007/crates/kice` crate is removed from the active Cargo workspace and lockfile.
- Remaining KICE source is historical material, not a current runtime or curation authority. Salvage must be justified component-by-component against current Exoskeleton contracts.
