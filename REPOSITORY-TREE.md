# Complete repository directory tree

- Repository: `ingeniosity-A2A/MA-Edge-Computing`
- Branch: `main`
- Source commit: `c29a0658a2a84137635c8303a471590939203ff7`
- Source tree: `2d8e27e89212ac1b76ce15e89634a2ab2f1f5d14`
- GitHub tree entries: 292
- Truncated: no

```text
MA-Edge-Computing/
├── .gitignore
├── apps/
│   ├── exo-gateway/
│   │   ├── .gitignore
│   │   ├── Cargo.lock
│   │   ├── Cargo.toml
│   │   └── src/
│   │       └── main.rs
│   ├── foundry-machine/
│   │   ├── .dockerignore
│   │   ├── .gitignore
│   │   ├── Cargo.lock
│   │   ├── Cargo.toml
│   │   ├── console/
│   │   │   ├── audio.js
│   │   │   ├── bridge.js
│   │   │   ├── console.css
│   │   │   ├── content-hash.js
│   │   │   ├── determinism.js
│   │   │   ├── emit.js
│   │   │   ├── gate.js
│   │   │   ├── index.html
│   │   │   ├── ingest.js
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
│   │   │   ├── ledger.js
│   │   │   ├── oil-gauge.html
│   │   │   ├── oil.css
│   │   │   ├── oil.js
│   │   │   ├── refactor.js
│   │   │   ├── transport.js
│   │   │   └── wire.js
│   │   ├── crates/
│   │   │   ├── ava-gate/
│   │   │   │   ├── Cargo.toml
│   │   │   │   └── src/
│   │   │   │       └── lib.rs
│   │   │   └── ava-written/
│   │   │       ├── Cargo.toml
│   │   │       └── src/
│   │   │           ├── lib.rs
│   │   │           └── main.rs
│   │   ├── docker-compose.yml
│   │   ├── Dockerfile
│   │   ├── foundry/
│   │   │   ├── artifacts/
│   │   │   │   └── .gitkeep
│   │   │   ├── inbox/
│   │   │   │   └── .gitkeep
│   │   │   ├── ledger/
│   │   │   │   └── .gitkeep
│   │   │   └── quarantine/
│   │   │       └── .gitkeep
│   │   ├── foundry_core.py
│   │   ├── IMAGE_DIGEST.txt
│   │   ├── MANIFEST.json
│   │   ├── PROVENANCE.md
│   │   ├── README.md
│   │   ├── server.py
│   │   ├── SHA256SUMS
│   │   ├── tests/
│   │   │   └── test_machine.py
│   │   └── verify.sh
│   └── steel-browser/
│       ├── CMakeLists.txt
│       ├── docker-compose.yml
│       ├── Dockerfile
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
│       ├── FROZEN-UI.md
│       ├── FROZEN-UI.sha256
│       ├── launch-stack.sh
│       ├── README.md
│       └── scripts/
│           └── verify-extension.py
├── artifacts/
│   └── ava007-vps-mainbrain/
│       └── curation/
│           ├── audex_phase2_scan.py
│           ├── AUDEX-CAPABILITY-BRIEF.md
│           ├── AUDEX-PHASE1-INVENTORY.json
│           ├── AUDEX-PHASE1-SHA256SUMS.txt
│           ├── AUDEX-PHASE2-INVENTORY.json
│           ├── AUDEX-PHASE2-SHA256SUMS.txt
│           └── KICE-CURATION-CONTAINER.md
├── ava007-frozen-ui.tar.gz
├── ava007-frozen-ui.zip
├── Capability Node/
│   └── Appless-Beeper/
│       ├── .gitignore
│       ├── Cargo.toml
│       ├── examples/
│       │   └── generate_vcards.rs
│       ├── LICENSE
│       ├── README.md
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
│       └── tests/
│           └── integration.rs
├── crates/
│   ├── rho-tailscale/
│   │   ├── .gitignore
│   │   ├── Cargo.lock
│   │   ├── Cargo.toml
│   │   └── src/
│   │       └── main.rs
│   └── stanza-tiers/
│       └── src/
│           └── two_band_router.rs
├── docs/
│   ├── AVA007_EDGE_CONNECTIVITY_RUNBOOK.md
│   ├── DEEP_FUSION_MEMORY_ARXIV_2610_25100.md
│   ├── DISTRIBUTED_COORDINATION_ARXIV_2401_18030.md
│   ├── INTELLIGENCE_COUPLING_24_16.md
│   └── KINETIC_INTELLIGENCE_COUPLING_ENGINE.md
├── HuggingFace/
│   └── README.md
├── HuggingFace/\n│   ├── hub.py\n│   └── test_hub.py\n├── kinetic-ava007/
│   ├── .gitignore
│   ├── Cargo.lock
│   ├── Cargo.toml
│   ├── crates/
│   │   ├── exo-gate/
│   │   │   ├── .gitignore
│   │   │   ├── Cargo.toml
│   │   │   └── src/
│   │   │       ├── clairic_extract.rs
│   │   │       ├── gate.rs
│   │   │       ├── lib.rs
│   │   │       ├── main.rs
│   │   │       └── receipt.rs
│   │   ├── kice/
│   │   │   ├── Cargo.toml
│   │   │   └── src/
│   │   │       └── lib.rs
│   │   ├── kinetic-consensus/
│   │   │   ├── Cargo.toml
│   │   │   └── src/
│   │   │       └── lib.rs
│   │   ├── kinetic-core/
│   │   │   ├── Cargo.toml
│   │   │   └── src/
│   │   │       ├── lib.rs
│   │   │       └── verdict.rs
│   │   ├── kinetic-dfm/
│   │   │   ├── Cargo.toml
│   │   │   └── src/
│   │   │       └── lib.rs
│   │   ├── kinetic-gate/
│   │   │   ├── Cargo.toml
│   │   │   └── src/
│   │   │       └── lib.rs
│   │   ├── kinetic-index/
│   │   │   ├── Cargo.toml
│   │   │   └── src/
│   │   │       └── lib.rs
│   │   └── kinetic-ledger/
│   │       ├── Cargo.toml
│   │       └── src/
│   │           └── lib.rs
│   ├── Makefile
│   ├── README.md
│   ├── rust-toolchain.toml
│   └── WHITEPAPER.md
├── ops/
│   └── network/
│       ├── edge-preflight.sh
│       ├── exoskeleton-agent/
│       │   ├── compose.override.yaml
│       │   └── README.md
│       ├── Makefile
│       ├── rustunnel/
│       │   └── README.md
│       ├── tailnet-policy-tags.hujson
│       ├── tailnet-policy.hujson
│       ├── tailnet-policy.live.hujson
│       ├── TAILNET-STATE.md
│       ├── tsbot/
│       │   ├── README.md
│       │   ├── test_tsbot.py
│       │   ├── tsbot.py
│       │   └── tsbot.service
│       ├── tsgrant/
│       │   ├── README.md
│       │   └── tsgrant.py
│       └── vps-install-tailscale.sh
├── packages/
│   └── csn/
│       └── ran-5g.yaml
├── README.md
├── REPOSITORY-TREE.md
├── S26ULTRA
├── Sensory-Nodes/
│   └── RadioNode/
│       ├── .gitignore
│       ├── ava007/
│       │   ├── __init__.py
│       │   └── capabilities.py
│       ├── bootstrap.py
│       ├── conftest.py
│       ├── CONSOLIDATION.md
│       ├── docs/
│       │   ├── HARDWARE_FREE_RAN_PROFILE.md
│       │   ├── RADIO_SPLIT.md
│       │   ├── RAN_BOUNDARY.md
│       │   ├── TRANSFER_MANIFEST.md
│       │   └── worklog.md
│       ├── pyproject.toml
│       ├── ran_capability/
│       │   ├── __init__.py
│       │   ├── adapter.py
│       │   ├── capability.py
│       │   ├── cli.py
│       │   ├── config.py
│       │   ├── control_loop.py
│       │   ├── fapo.py
│       │   ├── models.py
│       │   ├── protocol.py
│       │   ├── safety.py
│       │   └── srsran/
│       │       ├── __init__.py
│       │       ├── control_socket_adapter.py
│       │       ├── json_socket.py
│       │       └── twin.py
│       ├── README.md
│       ├── scripts/
│       │   └── interop_check.py
│       ├── srsran-patch/
│       │   ├── INTEGRATION.md
│       │   └── patches/
│       │       ├── 0001-scheduler-add-FAPO-control-expert-configuration.patch
│       │       ├── 0002-scheduler-add-FAPO-control-server-and-integrate-it-i.patch
│       │       ├── 0003-du-high-add-FAPO-control-app-configuration.patch
│       │       └── 0004-tests-add-FAPO-control-server-unit-tests-and-interop.patch
│       ├── tests/
│       │   ├── test_adapter_protocol.py
│       │   ├── test_capability_loop.py
│       │   ├── test_fapo_lyapunov.py
│       │   ├── test_fapo.py
│       │   ├── test_protocol.py
│       │   └── test_safety.py
│       └── tools/
│           └── fake_srsran.py
├── steel-ava007-browser-repo (1).zip
├── steel-ava007-browser-repo.tar (1).gz
└── Tailscale/
    ├── README.md
    └── RETIREMENT-INVENTORY.md
```
