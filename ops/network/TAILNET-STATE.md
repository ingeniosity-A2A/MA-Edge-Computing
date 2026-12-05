# Tailnet state — tail5f91a8.ts.net

Read live from the Tailscale API at **2026-12-01T22:05Z**. Two policy files live
in this directory and they are not the same thing:

| file | what it is |
| --- | --- |
| [tailnet-policy.live.hujson](tailnet-policy.live.hujson) | exact snapshot of the policy the tailnet **enforces today** |
| [tailnet-policy.hujson](tailnet-policy.hujson) | a **proposed** deny-by-default design for rustunnel, not applied |

`tailnet-policy-tags.hujson` is the tag-selector variant of the proposal. Read
the delta below before putting any of them into the admin console: a wrong
policy removes access rather than adding it.

## Applied and verified in the live policy

- **Grant 1 — mesh.** `s26-ultra`, `aperture`, `vps`, `tag:vps` →
  `vps`, `s26-ultra`, `aperture`, `tag:vps`, `tag:aperture` on `tcp:4040`,
  `tcp:8443`, `tcp:80`.
- **Grant 2 — SSH to the VPS, phone only.** `s26-ultra` → `vps` on `tcp:22`.
  Tailscale SSH needs `tcp:22` in a grant as well as an `ssh` rule.
- **Grant 3 — Aperture gateway.** `autogroup:member`, `tag:aperture`, `tag:vps` →
  `aperture`, `tag:aperture` on `tcp:4040`, `tcp:8443`, `tcp:80`, so a future
  member or a second tagged Aperture node inherits access without a policy edit.
- **Host aliases** are the only place an address appears: `aperture`
  100.121.66.90, `s26-ultra` 100.121.129.77, `vps` 100.91.36.108.
- **`nodeAttrs: []`**, so a Funnel cannot be switched on.
- **`ssh`** is two `check`-mode rules (re-auth, not `accept`); nonroot only on
  `tag:vps`, root only on `autogroup:self`.
- **`autoApprovers.exitNode: ["tag:vps"]`**.
- `tag:cybernet` exists in the live `tagOwners` with owners
  `ingeniosity-a2a@github`, `tag:aperture`, `tag:vps`, `tag:ava-007`,
  `autogroup:tagged`. It is included in the snapshot.

## Where the proposal differs from what is applied

1. **`hosts.aperture` points at a different device.** The proposal says
   `100.75.232.23`; the live alias is `100.121.66.90` (`aperture-1`). Both
   devices exist and both carry `tag:aperture` — see item 1 under *Not fixed*.
2. **None of the proposal's grants exist live.** `autogroup:admin` → `vps`
   `tcp:22`, `s26-ultra` → `vps` `tcp:4040`, `autogroup:member` → `vps`
   `tcp:20000-20050`, and `s26-ultra` → `autogroup:internet` are absent. Live
   reach to the VPS on 4040 comes from grant 1, not from a dedicated rule.
3. **The proposal has no `tagOwners`, `autoApprovers` or `nodeAttrs`.** Applying
   it would drop the `tag:cybernet` owners and the VPS exit-node auto-approval,
   and empty `nodeAttrs` on purpose is the only reason Funnel stays unavailable.
4. **The proposal records aperture as exit-node-not-allowed.** Live, both the
   phone and the VPS advertise and have approved `0.0.0.0/0` and `::/0`.

## Devices (5)

| device | address | tags | control | Tailscale SSH |
| --- | --- | --- | --- | --- |
| `aperture-1` | 100.121.66.90 | `tag:aperture` | connected | off |
| `aperture` | 100.75.232.23 | `tag:aperture` | connected | off |
| `Brianq's S26 Ultra` | 100.121.129.77 | — | connected | off |
| `vps-73b462c2` | 100.91.36.108 | `tag:vps` | connected | **on** |
| `localhost-0` | 100.88.30.26 | — | **not** connected (last seen 19:51Z) | off |

## Not fixed, or not verifiable from this environment

1. **Two devices answer to `aperture`.** `aperture-1` (100.121.66.90) is the one
   the `hosts.aperture` alias points at. The second, `aperture`
   (100.75.232.23, id `8153739125493431`), is **still authorised and online**.
   Both carry `tag:aperture`, so both reach the gateway through grant 3.
   It has not been deleted: the API exposes no delete-device call, and revoking
   authorisation was not attempted because it is a live node and that would cut
   access. If it is the stale registration, delete it in the admin console.
2. **Default routes on two devices.** Both the phone and the VPS advertise
   `0.0.0.0/0` and `::/0` **and** have them approved (`advertisedRoutes` and
   `enabledRoutes` both contain them) — that is how a device becomes an exit
   node. The VPS can auto-approve this via `autoApprovers.exitNode`. A policy
   file cannot remove an approved route; clear them per device in the admin
   console if neither should be an exit node.
3. **Public port 22.** An earlier probe found `40.160.36.228:22` open. Closing it
   requires the VPS host firewall and the provider security group. Not re-checked
   since; treat it as open.
4. **Tailscale SSH to Aperture** is unavailable (`sshEnabled: false` on both
   `aperture` nodes), so the `ssh` rules only cover the VPS and each member's own
   devices.
5. **The Steel browser stack is not running.** `apps/steel-browser` has never
   been started; that needs a shell on the VPS.

## Aperture admin access (added 2026-12-05, apply pending)

The snapshot above had **no** `tailscale.com/cap/aperture` grants, so the
gateway fell back to the default "everyone is admin" behavior described in
<https://tailscale.com/docs/aperture/how-to/set-up-admin-access>. The policy
file now carries two explicit grants:

- **grant 4** — `ingeniosity-a2a@github` -> `{ "role": "admin" }`
- **grant 5** — `*` -> `{ "role": "user" }` (chat portal; own sessions, usage
  and quotas only)

Admin wins when a login matches both. The wildcard is not removed: it is
narrowed from admin to user, so the saving login keeps access.

**Status: not applied.** This workspace has no `TS_API_KEY`/OAuth client and
the local `tailscaled` is down, so neither `tsgrant` nor the API can write the
policy from here. Paste `tailnet-policy.live.hujson` into **Access controls ->
policy file**, or apply it through the API with a `policy_file` token.

Verify after applying:

1. Open `http://aperture:4040/admin/settings/config` as
   `ingeniosity-a2a@github`; you must be able to read and edit the config.
2. As a non-admin member, open `/admin/` and confirm it redirects to `/chat`,
   and that `/sessions`, `/usage` and `/quotas` show only that user's data.
3. Confirm the gateway is reachable on the granted ports (`tcp:4040`,
   `tcp:8443`, `tcp:80`) and that `/metrics` stays closed unless
   `read_metrics` is granted.
