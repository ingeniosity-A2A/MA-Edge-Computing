# Rustunnel transport — VPS and Android edge nodes

**Role:** optional application-layer service transport alongside Tailscale.  
**Status:** design/runbook only; Rustunnel is **not deployed or end-to-end tested** in this environment.  
**Canonical document:** this file owns the Rustunnel design, deployment gates, and acceptance evidence. Do not create a second Rustunnel/5G integration specification; update this document as evidence changes.

## Architecture contract

- **Tailscale remains the network identity and access-control plane.** Its node identities, grants, routes, and Android VPN lifecycle remain authoritative.
- **Rustunnel is an application-layer tunnel/reverse-proxy transport.** It can publish a selected service through an authenticated tunnel; it is not a replacement VPN, general-purpose routed mesh, or substitute for Tailscale grants.
- **A2A is the application/protocol layer.** It consumes authorized connectivity; it does not own network attachment or tunnel establishment.
- **MA-Edge-Computing owns the transport integration.** AVA-007 and Exoskeleton consume a provider interface rather than embedding Rustunnel-specific control logic.
- **Android owns cellular/Wi-Fi attachment and the Tailscale app lifecycle.** Termux hosts user-space clients and diagnostics; it cannot manufacture modem capabilities or change carrier registration.
- **No public ingress by default.** Start with tailnet-only reachability. Public exposure requires a separate, explicit security decision.

The intended topology is:

`S26 Ultra / edge node → Android IP uplink → Tailscale identity + grants → Rustunnel tunnel → selected VPS/edge service`

Tailscale and Rustunnel operate at different layers and may coexist. A successful Tailscale peer connection does not prove Rustunnel works; a working Rustunnel tunnel does not prove the underlying service is authorized correctly.

## Known node and policy evidence

The repository's `ops/network/TAILNET-STATE.md` records a live-policy snapshot read on **2026-12-01**. Treat it as a dated snapshot, not live telemetry.

| Node | Tailnet address | Recorded role |
|---|---:|---|
| VPS `vps-73b462c2` | `100.91.36.108` | Linux host |
| S26 Ultra `brianqs-s26-ultra-1` | `100.121.129.77` | Android edge node |

The December 1 policy snapshot records the live mesh grant permitting TCP `4040`, `8443`, and `80` between the named tailnet nodes/tags. It does **not** establish that a Rustunnel process is installed, listening, authenticated, or passing data. It also does not establish permission for a proposed TCP forwarding range such as `20000-20050`; verify and authorize the actual range before using it.

Re-check current node status, grants, routes, addresses, and host listeners before deployment. Do not apply a proposed policy file over the live policy without reviewing the delta in `ops/network/TAILNET-STATE.md`.

## Exposure design

### Private tailnet-only mode — default

- Bind the Rustunnel control plane only to the VPS tailnet interface, or restrict it with host firewall rules to the required tailnet peers.
- Keep the dashboard, metrics, PostgreSQL, request inspector, and administrative APIs on loopback or another private management path.
- Use a dedicated per-purpose tunnel credential. Never commit tokens or database passwords.
- Allow only the specific data-plane port range required by the selected tunnel. Confirm that the live Tailscale grants and VPS firewall both permit that range.
- Keep destination-service authentication enabled. A Rustunnel token is not a Tailscale identity or an Exoskeleton Grant.

### Public ingress — not approved

Public ingress requires an explicit operator decision, controlled DNS, valid TLS, reviewed authentication/rate limits/audit logging, and a narrowly scoped public firewall policy. It also requires resolving the existing VPS HTTPS listener ownership before selecting ports. Nothing in this repository authorizes publishing the VPS or phone services to the public internet.

## Port and listener constraints

The last Rustunnel planning snapshot proposed control TCP `4040`, dashboard TCP `8443`, and a TCP forwarding range. These are **proposed Rustunnel settings, not verified Rustunnel listeners**.

Existing infrastructure constraints must be preserved:

- Tailscale Serve currently owns the VPS HTTPS entry point on `:443`; do not configure Rustunnel to bind `:443` without a deliberate listener/Serve design.
- Existing VPS `:6768` access is a separate service path and must not be repointed or disrupted as part of Rustunnel setup.
- Existing Steel Browser API `:3000` and CDP `:9223` are separate browser services. Rustunnel must not take either port.
- Existing `:8443` relay/Funnel usage is protected; do not assume it is available for a Rustunnel dashboard.
- Inspect current listeners and Tailscale Serve configuration immediately before any deployment. Historical port snapshots are not authority to bind a port.

## Deployment gates

Do not install or start Rustunnel until all gates below are satisfied:

1. **Source gate:** inspect the upstream repository `https://github.com/joaoh82/rustunnel`, select and record an immutable commit/tag, review its license and build instructions, and verify the actual CLI/config schema at that revision.
2. **Topology gate:** confirm tailnet-only mode, node identities, bind addresses, control port, forwarding range, and the intended destination service.
3. **Policy gate:** confirm the live Tailscale grants authorize the selected peers and ports. Do not broaden grants to an unrestricted mesh as a shortcut.
4. **Host gate:** inspect current listeners, firewall rules, Tailscale Serve mappings, available disk/RAM, and service ownership on both hosts.
5. **Credential gate:** generate separate credentials for the server administrator and each tunnel purpose; store them outside Git and rotate/revoke them independently.
6. **Service gate:** run the server as an unprivileged dedicated account; keep database and management surfaces private; use verified TLS configuration.
7. **Client gate:** build/install the Android client only after the server schema and pinned source revision are verified. Account for Android battery management and Termux process lifecycle.
8. **Acceptance gate:** prove authenticated control-plane connection and a real end-to-end data-plane transfer from the phone, then test reconnect and revocation.

### Read-only preflight

Run these checks on the VPS before selecting ports or installing anything:

```bash
echo '=== NODE ==='
hostname
tailscale status
tailscale ip -4
echo '=== LISTENERS ==='
sudo ss -lntup
echo '=== TAILSCALE SERVE ==='
tailscale serve status
echo '=== EXISTING SERVICES ==='
sudo systemctl --no-pager --type=service --state=running
echo '=== TOOLCHAIN ==='
rustc --version 2>&1 || true
cargo --version 2>&1 || true
```

On the S26 Ultra, verify Android has working IP connectivity first, then confirm the Tailscale app reports Connected. Use Termux only for user-space diagnostics and the Rustunnel client. Do not infer 5G registration from a successful internet request; verify radio technology in Android's permitted system surfaces.

## Required acceptance evidence

Record each layer independently. A pass at one layer does not imply a pass at another.

- [ ] Current VPS and S26 node identities/addresses confirmed.
- [ ] Current Tailscale grants and routes reviewed; only required peers/ports authorized.
- [ ] Cellular/Wi-Fi uplink works on the phone; connection type is recorded.
- [ ] Tailscale reports both nodes online and a peer/path test succeeds.
- [ ] Rustunnel source revision, binary versions, and effective configuration recorded.
- [ ] Server runs as an unprivileged account; management/database surfaces are private.
- [ ] Authenticated control-plane connection succeeds.
- [ ] A known, non-sensitive test service passes end-to-end over the tunnel.
- [ ] Invalid/revoked credentials are rejected.
- [ ] Tunnel recovers after client reconnect, phone sleep/wake, network transition, and server restart.
- [ ] Publicly reachable ports match the approved topology; no unintended listener is exposed.
- [ ] Destination service authorization remains effective independently of Rustunnel.

Do not mark Rustunnel deployed until the acceptance evidence is captured from both hosts.

## Network observability app — planned after browser access is stable

The next product is a network operations view, not another static architecture document. Build it after the mobile browser/front door is proven working.

Initial read-only scope:

- **Nodes:** VPS, S26 Ultra, Aperture peers, and registered capability/edge nodes; identity, role, address, online state, last-seen time.
- **Links:** Tailscale peer relationships, direct versus relay path where available, latency, packet loss, and route/grant context.
- **Transports:** Tailscale and Rustunnel shown as distinct layers; control-plane and data-plane health must not be conflated.
- **Services:** known listeners and service health, with explicit source and observation timestamp.
- **Events:** connect/disconnect, path changes, tunnel failures, credential rejection, and service health transitions.
- **Security:** grants and exposure posture shown as observed/configured state; never expose tokens, private keys, or secret config.
- **Provenance:** every displayed state carries its source, timestamp, and confidence/staleness indicator.

Start with read-only discovery and telemetry. Do not let the dashboard silently edit Tailscale policy, open firewall ports, create tunnels, or change node configuration. Any later control actions require explicit authorization, narrow scopes, and an auditable confirmation path.

The browser front door and its existing Steel Browser services must be verified first. Preserve the frozen frontend assets and existing `:3000`, `:9223`, `:6768`, and `:8443` ownership during that work.

## Upstream reference

- Rustunnel source: https://github.com/joaoh82/rustunnel
- Rustunnel documentation: https://www.rustunnel.com/docs
- Rustunnel self-hosting guide: https://www.rustunnel.com/docs/guides/self-hosting
- Tailscale grants reference: https://tailscale.com/docs/reference/syntax/grants
