# Hugging Face — MA-Edge-Computing

**Status:** Active integration boundary  
**Repository:** `ingeniosity-A2A/MA-Edge-Computing`  
**Scope:** Model and dataset discovery, curation, provenance, artifact handling, conversion, quantization, hosted inference/compute, and edge delivery.

Hugging Face is an intelligence supply-chain and compute integration for Ava-007 / Exoskeleton. It is not merely a model download endpoint, and it is not the runtime authority for edge nodes.

## Responsibilities

- **Discovery:** identify candidate models, datasets, and Spaces by task, architecture, license, framework, and capability.
- **Curation and evaluation:** inspect model cards, configurations, tokenizer assets, dependencies, licenses, safety notes, benchmarks, and hardware requirements before admission.
- **Provenance:** pin immutable Hub commit revisions; record source repository, revision, file inventory, hashes, license, and evaluation evidence for each admitted artifact.
- **Artifact lifecycle:** retrieve, stage, verify, convert, quantize, package, and promote model artifacts through explicit gates.
- **Compute and inference:** use approved Hugging Face hosted inference or compute only when the task, cost, data handling, and credentials are explicitly authorized.
- **Edge delivery:** distribute only verified, compatible artifacts to designated capability nodes or runtime hosts. A Hub upload or download is not a deployment.
- **Datasets and Spaces:** treat datasets and Spaces as separately reviewed inputs and services; do not assume their contents or execution are trusted.

## Boundaries

- Hugging Face supplies candidate intelligence, artifacts, and optional hosted compute. Ava-007 curation/gating and the target runtime retain admission and execution authority.
- Do not merge whole models or install a candidate directly into a production runtime. Use the extract → verify → install workflow and preserve the source artifact.
- No mutable `main`/branch reference is sufficient provenance for a promoted artifact. Pin the immutable commit SHA and verify file hashes.
- Never commit HF access tokens, API tokens, private repository credentials, or generated secrets. Read credentials from the approved secret store or process environment.
- Do not send private user data, memory, credentials, or operational secrets to hosted inference without explicit authorization and a data-handling review.
- Hosted Jobs, paid compute, gated-model access, and paid endpoints require explicit approval before use.
- A model's popularity, download count, benchmark score, or model-card claim is not certification. Validate compatibility, license, provenance, security, and task-specific behavior locally.
- Hugging Face does not control Tailscale identity, node enrollment, tailnet policy, or network grants.

## Existing implementation references

| Capability | Existing path |
|---|---|
| Audex model intake and revision-pinned Hub scan | `artifacts/ava007-vps-mainbrain/curation/audex_phase2_scan.py` |
| Audex capability brief and scan inventories | `artifacts/ava007-vps-mainbrain/curation/` |
| Browser Hugging Face integration entry | `apps/steel-browser/extensions/steel-custom-ui/` |

These paths are references to existing repository assets, not proof that a complete production Hub pipeline or hosted-compute integration is deployed.

## Admission sequence

1. Discover a candidate and capture its exact Hub repository ID and immutable revision.
2. Review model/dataset/Space metadata, license, model card, configuration, dependencies, and security posture.
3. Define the target task, hardware budget, runtime, context/memory requirements, and data boundary.
4. Download or stage only the required files; verify revision and cryptographic hashes.
5. Evaluate in an isolated environment. Record reproducible results and known limitations.
6. Convert or quantize only after baseline evaluation; verify output equivalence and runtime compatibility.
7. Promote an explicit artifact manifest to the target node. Keep rollback to the prior known-good artifact.
8. Record deployment evidence separately from Hub discovery or artifact acquisition.

## Integration status

This directory defines the ownership boundary and admission contract. It does not claim that every step above is already automated, that a particular model is approved, or that hosted compute is enabled. Production readiness requires executable gates, tests, credential handling, and deployment evidence.
