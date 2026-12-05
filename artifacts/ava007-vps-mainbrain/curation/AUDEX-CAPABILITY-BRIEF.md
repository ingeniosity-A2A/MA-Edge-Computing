# Audex Capability Brief — Phase 1 Forensic Evidence

**Status:** Metadata and header scan complete; capability classification remains provisional.  
**Scope:** Repository inventory, model configs, index maps, and Safetensors headers only. No tensor payloads were read, model weights loaded, inference run, or artifacts extracted.

## Source pin and provenance

- **Donor:** `nvidia/Nemotron-Labs-Audex-2B`
- **Immutable Hub revision:** `77b7e1a4de899769f22c1bc074db666601c28907`
- **Revision check:** Hub metadata queried at this exact revision and returned the same SHA.
- **Scan time:** `2026-11-30T04:02:30Z`
- **Scan method:** Python 3.13.5; standard-library HTTPS requests. Config/index JSON was fetched at the pinned revision. Safetensors were read using byte ranges for the 8-byte length prefix and JSON header; every response was required to be HTTP 206 with an exact `Content-Range`.
- **Command/result:** `python3 /root/.openclaw/tmp/audex_phase1_scan.py`; exit code `0`.
- **Inventory:** [`AUDEX-PHASE1-INVENTORY.json`](AUDEX-PHASE1-INVENTORY.json), SHA-256 `f252465e6f0adc99f5408c22054fde619abd29c95a480d0d27255b5bef076bc0`.
- **Scanner:** `/root/.openclaw/tmp/audex_phase1_scan.py`, SHA-256 `94650f652485e1323bd79488cb1d9f423d025c485505aae6ace3440f1ba7e1bb`.
- **Repository coverage:** 106 file entries; 8 model `config.json` files; 4 Safetensors index files; 5 Safetensors files with headers parsed. The parsed headers total 171,704 bytes, excluding the 8-byte prefixes and small config/index responses.

## Architecture and candidate paths

The root manifest names `checkpoint_folder_full` as the default checkpoint. Its config describes `NemotronDenseAudexForConditionalGeneration`: a 28-layer, 2,048-hidden-size text model (16 attention heads, 8 key/value heads, 9,216 intermediate size) integrated with a Qwen2 Audio encoder (32 layers, 1,280 model width, 20 heads). Its two available shards contain 717 tensors, all `BF16`; both shard headers match the index map.

The `checkpoint_folder_textonly` config describes `NemotronDenseForCausalLM` with 28 layers, 2,048 hidden size, 16 attention heads, 8 key/value heads, 9,216 intermediate size, and vocabulary size 131,072. Its index lists 227 tensors, but the referenced shard `model-00001-of-00002.safetensors` is absent from this pinned repository inventory. The text-only checkpoint therefore remains a **candidate thinking path by configuration and repository documentation only**; its tensor headers could not be verified.

Other inventoried components:

- `checkpoint_folder_audiogen`: 28-layer `NemotronDenseForCausalLM` config; its index lists 227 tensors but its referenced shard is absent.
- `audex_causal_speech_decoder`: `AudexCausalSpeechDecoderModel`, depth 12, hidden width 2,048, 32 heads; 80 `F32` tensors in one available header.
- `nv-whisper`: Qwen2 Audio configuration with a 32-layer, 1,280-width encoder; 487 `BF16` tensors in the available header.
- `enhancement_VAE`: audio codec/autoencoder configuration; 251 `F32` tensors in the available header.

The repository README describes text thinking/instruct modes and audio tasks. Those are publisher documentation claims, not behavior verified by this scan. Tensor names, shapes, dtypes, offsets, index maps, file sizes, and Hub LFS hashes are recorded in the JSON inventory.

## Findings and limits

- The available full checkpoint exposes a combined text/audio architecture. Config and tensor names identify component boundaries; they do not prove a separable “thinking” capability.
- The text-only and audio-generation index files refer to shard files absent from the pinned repository inventory. Their tensor layouts, dtypes, and exact checkpoint contents remain unknown.
- The model-card license is tagged `other`; licensing terms were not assessed here.
- No residual, capability, or performance claims are established. No inference, tensor extraction, quantization, or deployment occurred.
- The previously referenced `AUDEX-CAPABILITY-BRIEF.md` was not present in the available local worktrees or inspected curation branch; this file records the initial pinned evidence in the existing MA-Edge curation artifact area.

## Gate status

**Phase 1 source and header inventory: complete for files present at the pinned revision.** Missing text-only/audio-generation shards are explicit gaps. Any further capability attribution or extraction boundary review requires the existing briefs/specifications and the approved V1–V8 boundary evidence; this scan alone does not authorize extraction or HF Jobs.
