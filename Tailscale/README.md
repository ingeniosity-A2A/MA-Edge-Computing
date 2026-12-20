# Tailscale — MA-Edge-Computing

**Status:** Active network integration index  
**Repository:** `ingeniosity-A2A/MA-Edge-Computing`  
**Scope:** Tailscale identity, connectivity, policy, host operations, and edge-device boundaries.

This directory is the root-level entry point for the Tailscale integration in MA-Edge-Computing. It is an index and architecture boundary, not a second copy of the live implementation. Existing code remains in its established locations under `ops/network/` so existing scripts, service units, and runbooks are not broken.

## Architecture

Tailscale owns the encrypted network identity and access-control plane. It does **not** own Ava-007 reasoning, model curation, memory authority, or Exoskeleton orchestration.

- **VPS host:** the Tailscale daemon and CLI run on the Ubuntu VPS. The `tsbot` service is host-only and operates against that host's local Tailscale daemon.
- **S26 Ultra:** Android's Tailscale app owns phone VPN attachment, sign-in, and reconnect lifecycle. Termux hosts user-space tools and clients; it is not the VPS and does not own the Android VPN lifecycle.
- **Exoskeleton / Ava-007:** consume authorized private connectivity. They do not bypass Tailscale identity or grants.
- **Rustunnel:** optional application-layer transport. It is not a replacement for Tailscale, WireGuard identity, or tailnet grants.

## Canonical implementation map

| Capability | Canonical path |
|---|---|
| Ubuntu VPS installation | [`ops/network/vps-install-tailscale.sh`](../ops/network/vps-install-tailscale.sh) |
| Edge network preflight | [`ops/network/edge-preflight.sh`](../ops/network/edge-preflight.sh) |
| Host-only Tailscale operator/watchdog | [`ops/network/tsbot/`](../ops/network/tsbot/) |
| Human-approved tailnet policy editing | [`ops/network/tsgrant/`](../ops/network/tsgrant/) |
| Tailnet policy files | [`ops/network/tailnet-policy.hujson`](../ops/network/tailnet-policy.hujson), [`ops/network/tailnet-policy.live.hujson`](../ops/network/tailnet-policy.live.hujson) |
| Recorded tailnet state and policy differences | [`ops/network/TAILNET-STATE.md`](../ops/network/TAILNET-STATE.md) |
| Rustunnel transport | [`ops/network/rustunnel/`](../ops/network/rustunnel/) |
| Edge connectivity acceptance runbook | [`docs/AVA007_EDGE_CONNECTIVITY_RUNBOOK.md`](../docs/AVA007_EDGE_CONNECTIVITY_RUNBOOK.md) |
| Rust Tailscale integration experiment | [`crates/rho-tailscale/`](../crates/rho-tailscale/) |

## Policy and credential safety

1. Never commit auth keys, API keys, OAuth secrets, device authorization URLs, or generated credentials.
2. `tailnet-policy.live.hujson` is a dated snapshot, not a live API read. Its recorded state is from **2026-12-01**. Verify the current policy and device inventory before making access decisions.
3. `tailnet-policy.hujson` is a proposed policy, not the active policy. Do not apply it without reviewing the documented delta and validating the current operator access path.
4. `tsbot` must remain host-only and allowlisted. It must not gain authority to sign in, reconnect, change Android VPN state, or edit tailnet policy.
5. `tsgrant` remains a separate, human-approved policy editor. Policy writes require explicit apply; never hand policy mutation to an autonomous model.
6. Do not widen grants to make an application work. Confirm the exact peer, destination, protocol, and port first.
7. Tailscale Serve is tailnet-private; Funnel is public ingress. Do not enable Funnel as a shortcut.

## Operating sequence

1. Read the edge connectivity runbook and this directory's policy-state warning.
2. Inspect `tailscale status` and the actual device state on the relevant host.
3. Confirm the intended source and destination identities and ports.
4. Validate policy changes before applying them, with a known-good operator recovery path.
5. Test the real service over the tailnet; a successful ping alone does not prove application connectivity.
6. Record observed results and timestamp them. Do not turn a historical snapshot into a current-state claim.

## Scope boundary

This directory does not claim that any Tailscale host, device, route, grant, or service is currently online. Repository inspection verifies tracked code and documentation only; live tailnet state requires a fresh authenticated Tailscale/API or host-side check.

## Maintenance inventory

See [RETIREMENT-INVENTORY.md](RETIREMENT-INVENTORY.md) for the tracked implementation inventory and branch retirement comparison.

## Official references

- [Tailscale documentation](https://tailscale.com/kb/)
- [Tailscale grants](https://tailscale.com/docs/reference/grants)
- [Tailscale SSH](https://tailscale.com/kb/1193/tailscale-ssh/)
- [Tailscale Serve](https://tailscale.com/kb/1242/tailscale-serve/)
