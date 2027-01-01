# Complete repository directory tree

- Repository: `ingeniosity-A2A/MA-Edge-Computing`
- Branch: `main`
- Source commit: `deff964f3fdfb28d27d48cafc4f4e1080ebe95c9`
- GitHub tree entries: 299
- Truncated: no

```text
MA-Edge-Computing/
├── Capability Node/
│   └── Appless-Beeper/
│       ├── examples/
│       │   └── generate_vcards.rs
│       ├── src/
│       │   ├── app.rs
│       │   ├── config.rs
│       │   ├── dashboard.rs
│       │   ├── httpd.rs
│       │   ├── json.rs
│       │   ├── lib.rs
│       │   ├── main.rs
│       │   ├── multipart.rs
│       │   ├── sdui.rs
│       │   ├── sms.rs
│       │   ├── store.rs
│       │   └── vcard.rs
│       ├── tests/
│       │   └── integration.rs
│       ├── .gitignore
│       ├── Cargo.toml
│       ├── LICENSE
│       └── README.md
├── HuggingFace/
│   ├── containers.py
│   ├── hub.py
│   ├── test_containers.py
│   └── test_hub.py
├── Sensory-Nodes/
│   └── RadioNode/
│       ├── ava007/
│       │   ├── __init__.py
│       │   └── capabilities.py
│       ├── docs/
│       │   ├── HARDWARE_FREE_RAN_PROFILE.md
│       │   ├── RADIO_SPLIT.md
│       │   ├── RAN_BOUNDARY.md
│       │   ├── TRANSFER_MANIFEST.md
│       │   └── worklog.md
│       ├── ran_capability/
│       │   ├── srsran/
│       │   │   ├── __init__.py
│       │   │   ├── control_socket_adapter.py
│       │   │   ├── json_socket.py
│       │   │   └── twin.py
│       │   ├── __init__.py
│       │   ├── adapter.py
│       │   ├── capability.py
│       │   ├── cli.py
│       │   ├── config.py
│       │   ├── control_loop.py
│       │   ├── fapo.py
│       │   ├── models.py
│       │   ├── protocol.py
│       │   └── safety.py
│       ├── scripts/
│       │   └── interop_check.py
│       ├── srsran-patch/
│       │   ├── patches/
│       │   │   ├── 0001-scheduler-add-FAPO-control-expert-configuration.patch
│       │   │   ├── 0002-scheduler-add-FAPO-control-server-and-integrate-it-i.patch
│       │   │   ├── 0003-du-high-add-FAPO-control-app-configuration.patch
│       │   │   └── 0004-tests-add-FAPO-control-server-unit-tests-and-interop.patch
│       │   └── INTEGRATION.md
│       ├── tests/
│       │   ├── test_adapter_protocol.py
│       │   ├── test_capability_loop.py
│       │   ├── test_fapo.py
│       │   ├── test_fapo_lyapunov.py
│       │   ├── test_protocol.py
│       │   └── test_safety.py
│       ├── tools/
│       │   └── fake_srsran.py
│       ├── .gitignore
│       ├── CONSOLIDATION.md
│       ├── README.md
│       ├── bootstrap.py
│       ├── conftest.py
│       └── pyproject.toml
├── Tailscale/
│   ├── README.md
│   └── RETIREMENT-INVENTORY.md
├── apps/
│   ├── exo-gateway/
│   │   ├── src/
│   │   │   └── main.rs
│   │   ├── .gitignore
│   │   ├── Cargo.lock
│   │   └── Cargo.toml
│   ├── foundry-machine/
│   │   ├── console/
│   │   │   ├── instruments/
│   │   │   │   ├── audio-player/
│   │   │   │   │   ├── index.html
│   │   │   │   │   ├── lucide.min.js
│   │   │   │   │   ├── script.js
│   │   │   │   │   └── style.css
│   │   │   │   ├── calendar/
│   │   │   │   │   ├── index.html
│   │   │   │   │   ├── script.js
│   │   │   │   │   ├── style.css
│   │   │   │   │   └── three.min.js
│   │   │   │   ├── scanner/
│   │   │   │   │   ├── index.html
│   │   │   │   │   ├── script.js
│   │   │   │   │   └── style.css
│   │   │   │   ├── snowflake/
│   │   │   │   │   ├── index.html
│   │   │   │   │   ├── script.js
│   │   │   │   │   └── style.css
│   │   │   │   ├── spatial-hash/
│   │   │   │   │   ├── index.html
│   │   │   │   │   ├── script.js
│   │   │   │   │   └── style.css
│   │   │   │   └── spectral-line/
│   │   │   │       ├── index.html
│   │   │   │       ├── script.js
│   │   │   │       └── style.css
│   │   │   ├── audio.js
│   │   │   ├── bridge.js
│   │   │   ├── console.css
│   │   │   ├── content-hash.js
│   │   │   ├── determinism.js
│   │   │   ├── emit.js
│   │   │   ├── gate.js
│   │   │   ├── index.html
│   │   │   ├── ingest.js
│   │   │   ├── ledger.js
│   │   │   ├── oil-gauge.html
│   │   │   ├── oil.css
│   │   │   ├── oil.js
│   │   │   ├── refactor.js
│   │   │   ├── transport.js
│   │   │   └── wire.js
│   │   ├── crates/
│   │   │   ├── ava-gate/
│   │   │   │   ├── src/
│   │   │   │   │   └── lib.rs
│   │   │   │   └── Cargo.toml
│   │   │   └── ava-written/
│   │   │       ├── src/
│   │   │       │   ├── lib.rs
│   │   │       │   └── main.rs
│   │   │       └── Cargo.toml
│   │   ├── foundry/
│   │   │   ├── artifacts/
│   │   │   │   └── .gitkeep
│   │   │   ├── inbox/
│   │   │   │   └── .gitkeep
│   │   │   ├── ledger/
│   │   │   │   └── .gitkeep
│   │   │   └── quarantine/
│   │   │       └── .gitkeep
│   │   ├── tests/
│   │   │   └── test_machine.py
│   │   ├── .dockerignore
│   │   ├── .gitignore
│   │   ├── Cargo.lock
│   │   ├── Cargo.toml
│   │   ├── Dockerfile
│   │   ├── IMAGE_DIGEST.txt
│   │   ├── MANIFEST.json
│   │   ├── PROVENANCE.md
│   │   ├── README.md
│   │   ├── SHA256SUMS
│   │   ├── docker-compose.yml
│   │   ├── foundry_core.py
│   │   ├── server.py
│   │   └── verify.sh
│   └── steel-browser/
│       ├── extensions/
│       │   └── steel-custom-ui/
│       │       ├── background.js
│       │       ├── exo-stream.js
│       │       ├── manifest.json
│       │       ├── newtab.css
│       │       ├── newtab.html
│       │       ├── newtab.js
│       │       ├── sidepanel.html
│       │       └── sidepanel.js
│       ├── scripts/
│       │   └── verify-extension.py
│       ├── tailscale-status/
│       │   ├── Dockerfile
│       │   └── status_api.py
│       ├── CMakeLists.txt
│       ├── Dockerfile
│       ├── FROZEN-UI.md
│       ├── FROZEN-UI.sha256
│       ├── README.md
│       ├── docker-compose.yml
│       └── launch-stack.sh
├── artifacts/
│   └── ava007-vps-mainbrain/
│       └── curation/
│           ├── AUDEX-CAPABILITY-BRIEF.md
│           ├── AUDEX-PHASE1-INVENTORY.json
│           ├── AUDEX-PHASE1-SHA256SUMS.txt
│           ├── AUDEX-PHASE2-INVENTORY.json
│           ├── AUDEX-PHASE2-SHA256SUMS.txt
│           ├── KICE-CURATION-CONTAINER.md
│           └── audex_phase2_scan.py
├── crates/
│   ├── rho-tailscale/
│   │   ├── src/
│   │   │   └── main.rs
│   │   ├── .gitignore
│   │   ├── Cargo.lock
│   │   └── Cargo.toml
│   └── stanza-tiers/
│       └── src/
│           └── two_band_router.rs
├── docs/
│   ├── AVA007_EDGE_CONNECTIVITY_RUNBOOK.md
│   ├── DEEP_FUSION_MEMORY_ARXIV_2610_25100.md
│   ├── DISTRIBUTED_COORDINATION_ARXIV_2401_18030.md
│   ├── INTELLIGENCE_COUPLING_24_16.md
│   └── KINETIC_INTELLIGENCE_COUPLING_ENGINE.md
├── kinetic-ava007/
│   ├── crates/
│   │   ├── exo-gate/
│   │   │   ├── src/
│   │   │   │   ├── clairic_extract.rs
│   │   │   │   ├── gate.rs
│   │   │   │   ├── lib.rs
│   │   │   │   ├── main.rs
│   │   │   │   └── receipt.rs
│   │   │   ├── .gitignore
│   │   │   └── Cargo.toml
│   │   ├── kice/
│   │   │   ├── src/
│   │   │   │   └── lib.rs
│   │   │   └── Cargo.toml
│   │   ├── kinetic-consensus/
│   │   │   ├── src/
│   │   │   │   └── lib.rs
│   │   │   └── Cargo.toml
│   │   ├── kinetic-core/
│   │   │   ├── src/
│   │   │   │   ├── lib.rs
│   │   │   │   └── verdict.rs
│   │   │   └── Cargo.toml
│   │   ├── kinetic-dfm/
│   │   │   ├── src/
│   │   │   │   └── lib.rs
│   │   │   └── Cargo.toml
│   │   ├── kinetic-gate/
│   │   │   ├── src/
│   │   │   │   └── lib.rs
│   │   │   └── Cargo.toml
│   │   ├── kinetic-index/
│   │   │   ├── src/
│   │   │   │   └── lib.rs
│   │   │   └── Cargo.toml
│   │   └── kinetic-ledger/
│   │       ├── src/
│   │       │   └── lib.rs
│   │       └── Cargo.toml
│   ├── .gitignore
│   ├── Cargo.lock
│   ├── Cargo.toml
│   ├── Makefile
│   ├── README.md
│   ├── WHITEPAPER.md
│   └── rust-toolchain.toml
├── ops/
│   └── network/
│       ├── exoskeleton-agent/
│       │   ├── README.md
│       │   └── compose.override.yaml
│       ├── rustunnel/
│       │   └── README.md
│       ├── tsbot/
│       │   ├── README.md
│       │   ├── test_tsbot.py
│       │   ├── tsbot.py
│       │   └── tsbot.service
│       ├── tsgrant/
│       │   ├── README.md
│       │   └── tsgrant.py
│       ├── Makefile
│       ├── TAILNET-STATE.md
│       ├── edge-preflight.sh
│       ├── tailnet-policy-tags.hujson
│       ├── tailnet-policy.hujson
│       ├── tailnet-policy.live.hujson
│       └── vps-install-tailscale.sh
├── packages/
│   └── csn/
│       └── ran-5g.yaml
├── .exoskeleton-shared-deps.json
├── .gitignore
├── README.md
├── REPOSITORY-TREE.md
├── S26ULTRA
├── ava007-frozen-ui.tar.gz
├── ava007-frozen-ui.zip
├── steel-ava007-browser-repo (1).zip
└── steel-ava007-browser-repo.tar (1).gz
```
