# beeper

**Omnibus node of the 2nd Cybernetic Framework** — an app-less, network-agnostic
platform node in a single Rust crate.

`beeper` implements the full blueprint from the *Beeper* design document: an
entirely app-less control plane where a locked-down phone (no carrier trust, no
app installs) pulls real-time computing and storage over its working Wi-Fi
connection, with talk & text riding a Bring-Your-Own-Carrier (BYOC) API instead
of the locked cellular baseband.

```text
[ S26 Ultra Terminal ]   (Wi-Fi transport layer)
   |
   v
[ Cloudflare Edge / WAF ]            (optional, in front of the OCI VM)
   |
   v
[ OCI Private VM "Exoskeleton" ]     (Tailscale overlay, 100.x.y.z)
   |--> Omnibus runtime plane        <- this crate (`beeper serve`)
   |--> short-term memory            <- store::Ledger ring (last 64 events)
   |--> long-term memory             <- store::Ledger JSONL (DuckDB-friendly)
   |--> BYOC SMS dispatch            <- sms::* (Telnyx / gateway / dry-run)
   |--> app-less entry points        <- vcard + dashboard (data:text/html UI)
```

* **Zero third-party dependencies** in the default build — `std` only: the same
  binary runs on the OCI VM, in Termux on the phone, or cross-compiled anywhere.
  One optional feature (`telnyx`) adds a direct HTTPS carrier client.
* **No app installation** — the entire dashboard UI is embedded as a
  `data:text/html` URI inside a VCard `URL` property; the stock contacts app
  renders the control surface, and only the action endpoints touch the network.
* **Server-driven UI** — the layout lives on the server as a JSON component
  schema; every device adapts instantly when it changes.

## Build & test

```bash
cargo build                 # zero-dependency build (dry-run SMS provider)
cargo build --features telnyx   # + direct HTTPS Telnyx client (ureq/rustls)
cargo test                  # 59 tests: unit + integration (real TCP server)
```

## The CLI

```text
beeper serve    [--bind ADDR] [--upload-dir DIR] [--ledger PATH] [--token T]
                [--gateway URL | --telnyx | --dry-run]
beeper vcard    [--target cloud|termux] [--out FILE] [--folding]
beeper dashboard [--target cloud|termux] [--out FILE]
beeper schema   [--pretty]
beeper sms      --to NUMBER --msg TEXT [--gateway URL | --telnyx | --dry-run]
```

### Run the receiver plane (OCI VM)

```bash
./beeper serve --bind 0.0.0.0:8080 \
               --upload-dir ~/omnibus_vault/incoming_images \
               --ledger ~/omnibus_ledger.jsonl
```

### Run the Termux loopback node (on the phone)

```bash
./beeper serve --bind 127.0.0.1:8080 \
               --upload-dir ~/FORGEDXFILING/incoming_images
```

### Generate the app-less VCard entry points

```bash
./beeper vcard --target cloud   --out omnibus_widget.vcf        # routes to the OCI VM
./beeper vcard --target termux  --out omnibus_termux_widget.vcf # routes to 127.0.0.1
cargo run --example generate_vcards                              # both at once
```

Import the `.vcf` into the contacts app; tapping the card's URL opens the
embedded dashboard, `TEL` dials the SIP bridge (`tel:sip:control_plane@…`).
Add `--folding` to fold lines to the RFC 6350 75-octet limit (default matches
the blueprint's single-line artifacts, which import most reliably).

### Dispatch a real SMS from the terminal

```bash
./beeper sms --to +14045550100 --msg "System Check: Hello from the overlay."
# with a carrier:
BEEPER_TELNYX_API_KEY=… ./beeper sms --to +14045550100 --msg "Hello" --telnyx
# or through a plain-HTTP gateway on the overlay:
./beeper sms --to +14045550100 --msg "Hello" --gateway http://100.129.159.107:9090/relay
```

## HTTP endpoints

| route | method | blueprint role |
|---|---|---|
| `/` (alias `/dashboard`) | GET | CSR dashboard — the hardcoded core view, `?target=cloud\|termux` |
| `/ui/main` | GET | SDUI page, rendered server-side from the schema |
| `/ui/schema` | GET | the SDUI component layout schema (JSON) |
| `/vcard` | GET | generated `.vcf` (`?target=termux` for the loopback variant) |
| `/sms` | GET, POST | dispatch real SMS via the BYOC provider (`to`, `msg` params) |
| `/upload` | POST | multipart telemetry ingestion (binary pipeline) |
| `/log` | POST | record a generic event into the rings (`{"kind":"voice",…}`) |
| `/stats` | GET | live counters + the recent short-term memory |
| `/health` | GET | liveness probe |

Example round-trips:

```bash
# SMS dispatch (the blueprint's curl script, against the Rust plane):
curl "http://100.129.159.107:8080/sms?to=%2B14045550100&msg=System+Check"

# Telemetry ingestion (binary pipeline):
curl -F "file=@telemetry.png" http://100.129.159.107:8080/upload

# Every event lands in the long-term ledger as one JSON line:
# {"kind":"upload","ts":"2026-11-27T01:09:23Z","bytes":28,"file":"shot.png"}
```

## Storage rings (DuckDB-shaped memory)

The blueprint anchors a two-tier database: a lean, atomic short-term context
store for the core runtime, and a persistent long-term data lake. `Ledger`
implements the same shape: a bounded in-process ring (64 events, the
short-term memory) plus an append-only JSONL log (the long-term memory).
Every line is one flat JSON object, so the long-term tier loads directly into
DuckDB:

```sql
-- from a DuckDB session (local file or the DuckDB server on the OCI VM):
CREATE TABLE exoskeleton AS SELECT * FROM read_json_auto('omnibus_ledger.jsonl');
SELECT kind, count(*) FROM exoskeleton GROUP BY kind;
```

## Configuration

Every field is overridable with a `BEEPER_*` environment variable:
`BEEPER_NODE_NAME`, `BEEPER_ORG`, `BEEPER_TAILSCALE_IP`, `BEEPER_BIND`,
`BEEPER_TERMUX_ADDR`, `BEEPER_UPLOAD_DIR`, `BEEPER_LEDGER_PATH`,
`BEEPER_SMS_FROM`, `BEEPER_SMS_DEMO_TO`, `BEEPER_SIP_TARGET`, `BEEPER_TOKEN`,
`BEEPER_TELNYX_API_KEY`.

Defaults mirror the blueprint (Tailscale IP `100.129.159.107`, Termux loopback
`127.0.0.1:8080`, DID `+14045550199`, demo destination `+14045550100`, SIP
bridge `control_plane@100.129.159.107`). Generated action URLs use the Tailscale
IP with the bound port, so running on `:8080` yields
`http://100.129.159.107:8080/...` exactly like the design.

## SMS providers

| flag | provider | network |
|---|---|---|
| *(default)* | `DryRunProvider` | none — validates, mints a receipt, records the dispatch |
| `--gateway URL` | `WebhookGatewayProvider` | plain-HTTP POST of the Telnyx-shaped payload to a relay on the overlay (Cloudflare Worker in front of Telnyx, Termux:API bridge, any BYOC webhook) |
| `--telnyx` *(feature)* | `TelnyxProvider` | direct HTTPS `POST /v2/messages` against `api.telnyx.com` with bearer auth (requires `--features telnyx` + `BEEPER_TELNYX_API_KEY`) |

Implement `SmsProvider` to add any other carrier.

## Security notes

* The design intent is that the node is reachable only over the Tailscale
  overlay and/or behind the Cloudflare WAF — do not expose the port directly to
  the public internet.
* Set `BEEPER_TOKEN` (or `--token`) to gate the mutating endpoints (`/sms`,
  `/upload`, `/log`) behind an entry token delivered via
  `Authorization: Bearer …` or `?token=…`; the token is embedded into the
  generated dashboard action URLs automatically.
* Uploaded filenames are sanitized (path traversal, separators and unexpected
  characters are neutralized) and bodies are capped (64 MiB).
* The server sends CORS headers because the embedded `data:`-origin webviews
  post cross-origin to the loopback and overlay endpoints.

## Crate layout

```text
src/
  lib.rs        crate root + architecture docs
  config.rs     NodeConfig: blueprint defaults + BEEPER_* env overrides
  json.rs       minimal JSON parser/serializer (SDUI schemas, API bodies)
  vcard.rs      RFC 6350 VCard builder: escaping, folding, data-URI encoding
  sdui.rs       server-driven UI: components -> JSON schema -> universal renderer
  dashboard.rs  the app-less CSR widget + the self-contained VCard card
  httpd.rs      threaded HTTP/1.1 server (CORS, multipart, chunked, HEAD/OPTIONS)
  multipart.rs  multipart/form-data parsing + filename sanitization
  sms.rs        BYOC dispatch: dry-run / webhook gateway / Telnyx (feature)
  store.rs      storage rings: short-term memory + long-term JSONL ledger
  app.rs        the Omnibus runtime plane: routing + all endpoints
  main.rs       the beeper CLI
examples/generate_vcards.rs   writes both .vcf entry points
tests/integration.rs          end-to-end tests over a real TCP socket
```

## License

MIT — see [LICENSE](LICENSE).
