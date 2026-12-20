> **RETIRED — 2026-12-19.** This container specification is retired with KICE. Do not build or run it and do not treat its donor allowlist, gates, or approval sequence as current policy. Historical record only.

---

# KICE Curation Container Specification

**Version:** 1.0  
**Status:** Specification only; no image built and no infrastructure provisioned.  
**Scope:** CPU-only forensic inspection of the five approved model donors' configuration and tensor headers.  
**Authority:** This document defines the Curation Lab execution boundary. It does not authorize model extraction, weight loading, HF downloads, GPU jobs, artifact publication, or deployment. Audex remains Ava-007's thinking backbone; coding models remain separate capabilities. This container specification does not select or promote model roles, and it does not verify a residual-zero extraction.

## 1. Gate sequence and current baseline

| Gate | Requirement | State |
|---|---|---|
| 1. KICE baseline | Run the locked KICE workspace tests and preserve their current source baseline | **Green** |
| 2. Container specification | Freeze this execution contract before image implementation | **Specified** |
| 3. Donor forensics | Scan allowlisted donor configs and safetensors headers only | Not run |
| 4. Capability briefs | Record evidence/extraction boundaries for Audex, Super Refactoring, Kinetics, and Circuit #1 | Not part of this container build |
| 5. HF Pro compute gate | Consider only after local gates pass and the private artifact destination and Phase 0–4 plan are approved | Not authorized |

Gate 1 evidence:

- Repository: `MA-Edge-Computing/kinetic-ava007`
- Commit: `1d42243f630f8d2ada6eb4d79ce0e37a18ff8c4c`
- Toolchain: `rustc 1.99.1`, `cargo 1.99.1`
- Command: `cargo test --locked`
- Result: 36 passed, 0 failed, 1 ignored; all workspace unit and doc-test targets completed successfully.
- The ignored test is `exo_gate::gate::tests::foil_coder_live`.
- The repository was clean before and after the run. Tests are embedded in tracked Rust sources; no separate frozen-test manifest was present. The baseline is therefore the test source at the commit above.

## 2. Locked image and toolchain

- Runtime format: OCI image, built and run by Docker-compatible tooling.
- Base: official Debian 13 slim image, pinned by platform-specific image digest. `debian:13-slim` may be used only as a lookup label; builds and runs must consume the recorded digest, never a floating tag.
- Target platform: `linux/amd64` unless the donor storage host is explicitly recorded as another architecture and a separate image digest is pinned for it.
- Rust: match the KICE workspace's checked-in `kinetic-ava007/rust-toolchain.toml` (`1.99.1`, minimal profile, `rustfmt` and `clippy`). Cargo operations must use the checked-in `Cargo.lock` and `--locked`; build-time dependency resolution must not update the lockfile.
- Forensic utilities: begin with Debian system tools and a small, versioned scanner. Do not install Transformers, Accelerate, PEFT, bitsandbytes, model-serving packages, or other extraction frameworks before the header scan demonstrates a specific need and that need is separately approved.
- Before any image build, create a lock manifest recording the Debian base digest, platform, Docker/OCI builder version, Debian snapshot/repository state, exact package versions, Rust toolchain release/components, scanner source revision, and hashes of all build inputs. Missing pins block the build.

## 3. Workload profile

Initial profile is **CPU-only forensic scan**. It may read model configuration and metadata and parse safetensors headers to enumerate tensor names, dimensions, dtypes, and offsets. It must not deserialize, allocate, map, or evaluate tensor payloads. No CUDA, ROCm, accelerator libraries, GPU device nodes, or GPU runtime is included or mounted.

The scan is limited to the five explicitly approved donors. Before a run, each donor must have an immutable source/revision identifier, an allowlisted local directory, and a source-file manifest. The scanner fails closed on an unlisted path, invalid header, out-of-file tensor range, malformed dimensions, or unsupported format. Unknown metadata is reported as unknown, not inferred.

## 4. Mounts and filesystem boundary

- Donors: one or more explicit bind mounts under `/donors`, read-only, with `nosuid`, `nodev`, and `noexec`. Never mount a parent directory that contains unrelated user data. Reject symlinks that resolve outside the approved donor root.
- Scratch: one per-run, disposable writable mount at `/scratch`, separate from donors and the source checkout. Apply `nosuid`, `nodev`, and `noexec`; enforce a 10 GiB quota on a quota-capable filesystem/volume and verify that quota before each run. Do not rely on an unsupported Docker storage-driver size option. If the runtime cannot enforce the quota, refuse the run. Scratch may hold only scan intermediates and candidate reports.
- Container root filesystem: read-only. `/tmp` and runtime temporary paths use bounded tmpfs. No home-directory, SSH, cloud credential, Docker socket, repository, or general host filesystem mounts.
- The container cannot write directly to the artifact tree. A host-side promotion step verifies the output manifest and hashes before copying approved reports into the curation artifact store.

## 5. Isolation and network policy

- Run as a fixed non-root UID/GID; enable `no-new-privileges`; drop all Linux capabilities; use the default seccomp profile and host AppArmor profile where available.
- Never use privileged mode, host PID/IPC/network namespaces, added devices, host mounts, exposed ports, or a writable Docker socket.
- Disable network access for scan jobs (`--network=none`). Donor acquisition, if later approved, is a distinct host-side step with its own source pin and checksum; the scanner receives local read-only snapshots only.
- Do not pass HF tokens, API keys, SSH credentials, cookies, or other secrets into the image or run environment.
- If any required isolation control is unavailable, refuse the run and record the failure. Do not silently weaken the profile.

## 6. Resource ceilings

Initial per-job hard ceilings:

| Resource | Limit |
|---|---:|
| CPU | 2 cores |
| Memory | 8 GiB; memory plus swap capped at 8 GiB |
| Scratch storage | 10 GiB quota |
| Processes/threads | 128 PIDs |
| Shared memory | 64 MiB |
| Wall time | 60 minutes per donor scan |
| GPU | None; no device access |

The runner must enforce limits rather than relying on application-level checks. Record actual peak CPU, memory, scratch use, duration, and exit status. Any increase requires a revised, reviewed spec and a reason based on scan evidence.

## 7. Reproducibility and provenance

Every run records a machine-readable manifest containing:

- spec version, run ID, UTC start/end time, operator, and gate;
- repository commit and clean/dirty state;
- image name, immutable digest, target platform, builder/runtime versions, and host kernel/architecture;
- exact tool versions and scanner source hash;
- donor IDs, source revisions, file paths relative to the approved root, sizes, and SHA-256 hashes;
- exact command and arguments, resource limits, isolation settings, and exit status;
- output paths, byte sizes, SHA-256 hashes, and validation results.

A rerun against the same donor and image pins must be comparable. Differences in tensor inventory or metadata are reported explicitly; timestamps and nondeterministic log fields are excluded from semantic comparisons. Never claim bitwise reproducibility unless the output hashes match.

## 8. Artifact contract

Allowed Phase 1–2 outputs are limited to source/config inventory, architecture/config fields, tensor names, dimensions, dtypes, header offsets/lengths, donor/file hashes, scanner logs, and the run manifest. Full weight tensors and copied model files are not outputs of this phase.

An artifact may advance only when:

1. its source and tool provenance are complete;
2. its SHA-256 is present and verifies;
3. its schema and safety checks pass;
4. the output is explicitly allowlisted for the next gate; and
5. the gate decision and reviewer are recorded.

Incomplete, unhashed, provenance-free, or unreviewed output remains scratch data and cannot be promoted. Do not place credentials or unrelated personal data in manifests or logs.

## 9. Deferred work and stop conditions

This specification does not build an image, install Docker, provision a runner, fetch donors, load full weights, install extraction frameworks, start HF GPU Jobs, extract or quantize models, or deploy artifacts. The next planned work after this specification is the approved CPU-only scan of five pinned donors, after their exact identities and local snapshots are available.

Stop and seek a revised gate decision if a scan requires full tensor loading, GPU access, network access, expanded mounts, a new extraction framework, higher resource limits, or output beyond the Phase 1–2 artifact contract.

## 10. Rollback

The specification is documentation only. Revert the commit or remove this file to withdraw it. No runtime state, image, donor, or infrastructure is changed by writing this document.
