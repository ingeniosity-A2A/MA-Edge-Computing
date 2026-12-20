# Tailscale host agent (tsbot)

**Status:** Active host-only VPS service.  
**Owner:** MA-Edge-Computing network operations.  
**Runs on:** The Ubuntu VPS that owns the local `tailscaled` daemon and CLI.

## Authority boundary

`tsbot` observes and operates the VPS's local Tailscale client. It does not run on the S26 Ultra, Termux, or Android. The Android Tailscale app owns the phone's sign-in, VPN attachment, and reconnect lifecycle.

The daemon is not a tailnet policy editor and must not be given credentials or code paths that can rewrite policy. Policy changes belong to the separate, human-operated `tsgrant` utility.

## Modes

- `tsbot --daemon` — systemd watchdog loop.
- `tsbot --once` — one health pass.
- `tsbot "question"` — one interactive operator request.
- `tsbot` — interactive terminal session.

## Command boundary

The implementation uses an explicit argv allowlist. It includes read-only status, netcheck, IP, version, DNS status, ping, and selected local preference operations. It intentionally excludes sign-in/out, `up`, `down`, Serve, Funnel, certificate, debug, and policy mutation commands.

The unattended watchdog has a narrower repair path: it may clear a failed exit-node preference only after repeated failed probes. Interactive state-changing commands require confirmation at the VPS terminal. A model response is not confirmation.

## Service and deployment files

- `tsbot.py` — implementation.
- `tsbot.service` — systemd unit; runs as root because the CLI communicates with the root-owned daemon socket. Filesystem writes are restricted to its state and log locations.
- `ops/network/Makefile` — operational helper targets.
- `ops/network/vps-install-tailscale.sh` — package/service installation; does not authenticate or change routes.

## Configuration hygiene

- Keep `OPENROUTER_API` and any provider credentials in a root-owned environment file with restrictive permissions.
- Never put API keys, Tailscale auth keys, OAuth secrets, or device credentials in Git.
- `TS_DRY_RUN=1` reports intended repairs without applying them.
- Do not copy the VPS daemon configuration to Android.

## Verification

Repository inspection confirms the tracked implementation and service definition only. A live health check requires shell access on the VPS:

```sh
sudo systemctl status tsbot tailscaled
sudo tailscale status
sudo journalctl -u tsbot -n 100 --no-pager
```

Do not claim the VPS service or tailnet is healthy without fresh command output.
