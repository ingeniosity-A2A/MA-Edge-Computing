# Tailscale integration inventory and branch retirement

**Updated:** 2026-12-19  
**Scope:** MA-Edge-Computing main branch and requested legacy branches.

## Current implementation inventory

The Tailscale implementation is already distributed across established paths. The root `Tailscale/` directory is the navigation and architecture boundary; it does not duplicate implementation files.

- `ops/network/vps-install-tailscale.sh` — Ubuntu package/service bootstrap; deliberately does not authenticate, advertise routes, enable forwarding, or open ports.
- `ops/network/edge-preflight.sh` — edge network diagnostics.
- `ops/network/tsbot/` — host-only VPS watchdog/operator. Its command allowlist excludes login, logout, up/down, Serve, Funnel, and policy mutation.
- `ops/network/tsgrant/` — separate human-approved policy editor with validation, ETag/If-Match, snapshots, and lockout guard.
- `ops/network/tailnet-policy.live.hujson` — dated live-policy snapshot (2026-12-01).
- `ops/network/tailnet-policy.hujson` — proposed policy; not the live policy.
- `ops/network/TAILNET-STATE.md` — records the difference between those policy files and historical device state.
- `ops/network/rustunnel/` — optional application-layer transport, not a VPN replacement.
- `crates/rho-tailscale/` — Rust experiment; its current source describes a placeholder listener, not a verified production Tailscale transport.

## Requested branch retirement assessment

Branch comparisons were run against `main` on 2026-12-19. The ahead counts and unique-file lists below are the relevant retirement evidence; behind counts are intentionally omitted because `main` continued receiving this realignment while the inventory was being written.

| Branch | Ahead of main | Unique files | Disposition |
|---|---:|---:|---|---|
| `air-ava007-migration` | 0 | none | Delete candidate; no unique commits |
| `feat/s26ultra-tailsocks-edge` | 0 | none | Delete candidate; no unique commits |
| `dialer/container-apk-build` | 1 | `apps/Ava007-Dialer/container/Dockerfile`; `apps/Ava007-Dialer/scripts/build-apk-container.sh` | Preserve/review two unique build files before deletion |
| `feature/novadial-ava007-rotary` | 2 | `apps/NovaDial-Ava007/ROTARY-INTEGRATION.md`; `Ava007RotarySelectorView.kt`; `activity_dialpad.xml` | Preserve/review unique rotary implementation before deletion |
| `s26ultra/geniex-chat-android-ref` | 1 | `S26ULTRA` (modified); `docs/MEC-WORKSPACE.md`; `docs/container-apk-build.md`; `docs/uiverse-card-refs.md` | Reconcile modified file and preserve/review three unique docs before deletion |

### Deletion limitation

The connected GitHub operations available in this session support branch discovery and comparison, but do not expose a branch-delete operation. No branch has been deleted. The two zero-ahead branches are safe deletion candidates based on comparison; the three divergent branches must retain their unique content before deletion. Do not force-reset or overwrite these branches as a substitute for deleting them.

## Retirement and preservation rules

- KICE is retired as an active intelligence-curation/coupling architecture.
- The `kinetic-ava007/crates/kice` crate has been removed from the active Cargo workspace and lockfile.
- The wider `kinetic-ava007` source tree remains as historical material pending component-by-component salvage review. It is not a current runtime or curation authority.
- Do not remove independently useful device, edge, RF, memory, or transport components solely because they shared a retired parent project.
- Any salvaged component must be evaluated against current Exoskeleton runtime contracts and the capability-specific curate → extract → validate → inject workflow.
