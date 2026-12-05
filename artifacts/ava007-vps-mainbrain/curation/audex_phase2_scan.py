#!/usr/bin/env python3
"""Read-only Hugging Face repository and Safetensors header inventory."""

import hashlib
import json
import platform
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = "nvidia/Nemotron-Labs-Audex-2B"
API = f"https://huggingface.co/api/models/{REPO}/revision/main?blobs=true"
BASE = f"https://huggingface.co/{REPO}/resolve/{{revision}}/{{path}}"
OUT = Path(__file__).resolve().parent / "AUDEX-PHASE2-INVENTORY.json"


def request(url, headers=None, attempts=4, expected_status=None, expected_range=None,
            max_bytes=16 * 1024 * 1024):
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=45) as response:
                response_headers = dict(response.headers)
                content_range = response_headers.get("Content-Range") or response_headers.get("content-range")
                if expected_status is not None and response.status != expected_status:
                    raise RuntimeError(f"Unexpected HTTP status {response.status} for {url}; body not read")
                if expected_range is not None and content_range != expected_range:
                    raise RuntimeError(f"Unexpected Content-Range {content_range!r} for {url}; body not read")
                content_length = response_headers.get("Content-Length") or response_headers.get("content-length")
                if content_length is not None and int(content_length) > max_bytes:
                    raise RuntimeError(f"Response exceeds {max_bytes}-byte read limit for {url}")
                content = response.read(max_bytes + 1)
                if len(content) > max_bytes:
                    raise RuntimeError(f"Response exceeds {max_bytes}-byte read limit for {url}")
                return response.status, response_headers, content
        except urllib.error.HTTPError as exc:
            if exc.code in (429, 500, 502, 503, 504) and attempt + 1 < attempts:
                time.sleep(1 + attempt)
                continue
            raise


def want_metadata(path):
    name = path.rsplit("/", 1)[-1]
    return (
        name == "config.json"
        or name in {"generation_config.json", "tokenizer_config.json",
                    "special_tokens_map.json", "model.safetensors.index.json"}
        or name.endswith(".safetensors.index.json")
    )


def main():
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    status, _, body = request(API, {"User-Agent": "audex-header-inventory/1.0"})
    repo_info = json.loads(body)
    revision = repo_info.get("sha")
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise RuntimeError("Hub API did not return an immutable 40-character commit SHA")

    siblings = repo_info.get("siblings", [])
    files = []
    metadata = {}
    safetensors = []
    for sibling in sorted(siblings, key=lambda x: x.get("rfilename", "")):
        path = sibling.get("rfilename")
        if not path:
            continue
        lfs = sibling.get("lfs") or {}
        entry = {
            "path": path,
            "size": sibling.get("size"),
            "lfs_sha256": lfs.get("sha256") or lfs.get("oid"),
            "lfs_size": lfs.get("size"),
        }
        files.append(entry)
        if path.endswith(".safetensors"):
            safetensors.append(entry)
        if want_metadata(path):
            st, hdr, content = request(BASE.format(revision=revision, path=path))
            metadata[path] = {
                "http_status": st,
                "sha256": hashlib.sha256(content).hexdigest(),
                "bytes": len(content),
                "json": json.loads(content),
            }

    headers = []
    for shard in safetensors:
        path = shard["path"]
        url = BASE.format(revision=revision, path=path)
        size = shard.get("size") or shard.get("lfs_size")
        if not isinstance(size, int) or size < 8:
            raise RuntimeError(f"Missing or invalid file size for {path}")
        st, h, prefix = request(
            url, {"Range": "bytes=0-7", "Accept-Encoding": "identity"},
            expected_status=206, expected_range=f"bytes 0-7/{size}", max_bytes=8,
        )
        content_range = h.get("Content-Range") or h.get("content-range")
        if st != 206 or content_range != f"bytes 0-7/{size}" or len(prefix) != 8:
            raise RuntimeError(f"Refusing non-range prefix response for {path}: HTTP {st}, {content_range}")
        header_len = int.from_bytes(prefix, "little", signed=False)
        if header_len <= 1 or header_len > min(size - 8, 64 * 1024 * 1024):
            raise RuntimeError(f"Invalid Safetensors header length {header_len} for {path}")
        st, h, raw_header = request(
            url,
            {"Range": f"bytes=8-{7 + header_len}", "Accept-Encoding": "identity"},
            expected_status=206, expected_range=f"bytes 8-{7 + header_len}/{size}",
            max_bytes=header_len,
        )
        expected_range = f"bytes 8-{7 + header_len}/{size}"
        content_range = h.get("Content-Range") or h.get("content-range")
        if st != 206 or content_range != expected_range or len(raw_header) != header_len:
            raise RuntimeError(f"Refusing non-range header response for {path}: HTTP {st}, {content_range}")
        parsed = json.loads(raw_header)
        tensors = {}
        for name, desc in parsed.items():
            if name == "__metadata__":
                continue
            begin, end = desc["data_offsets"]
            if begin < 0 or end < begin or end > size - 8 - header_len:
                raise RuntimeError(f"Out-of-file tensor range for {path}:{name}")
            tensors[name] = {
                "dtype": desc.get("dtype"),
                "shape": desc.get("shape"),
                "data_offsets": desc.get("data_offsets"),
                "shard": path,
            }
        headers.append({
            "path": path,
            "file_size": size,
            "lfs_sha256": shard.get("lfs_sha256"),
            "http_prefix_status": 206,
            "prefix_content_range": f"bytes 0-7/{size}",
            "header_length": header_len,
            "header_http_status": 206,
            "header_content_range": expected_range,
            "header_sha256": hashlib.sha256(raw_header).hexdigest(),
            "tensor_count": len(tensors),
            "metadata": parsed.get("__metadata__", {}),
            "tensors": tensors,
        })

    end = datetime.now(timezone.utc).isoformat(timespec="seconds")
    result = {
        "schema_version": 1,
        "donor": REPO,
        "resolved_ref": "main",
        "revision": revision,
        "started_utc": started,
        "completed_utc": end,
        "method": "Hugging Face model API plus exact HTTP Range requests; no tensor payload reads",
        "scanner": {
            "path": Path(__file__).name,
            "sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "command": f"python3 {Path(__file__).name}",
        },
        "repository_metadata": {
            "api_http_status": status,
            "id": repo_info.get("id"),
            "private": repo_info.get("private"),
            "last_modified": repo_info.get("lastModified"),
            "license": repo_info.get("cardData", {}).get("license"),
        },
        "file_count": len(files),
        "files": files,
        "metadata_files": metadata,
        "safetensors_header_count": len(headers),
        "safetensors_headers": headers,
        "limits": [
            "Tensor names, shapes, dtypes, and offsets are structural metadata only; they do not prove semantic capability.",
            "No full model weights, tensor payloads, inference, extraction, or quantization were performed.",
        ],
    }
    OUT.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    digest = hashlib.sha256(OUT.read_bytes()).hexdigest()
    sums = OUT.with_name("AUDEX-PHASE2-SHA256SUMS.txt")
    sums.write_text(f"{digest}  {OUT.name}\n", encoding="utf-8")
    tensor_count = sum(x["tensor_count"] for x in headers)
    print(json.dumps({
        "revision": revision,
        "files": len(files),
        "metadata_files": len(metadata),
        "safetensors_shards": len(headers),
        "header_tensors": tensor_count,
        "inventory_sha256": digest,
        "inventory": str(OUT),
        "scanner_sha256": result["scanner"]["sha256"],
    }, indent=2))


if __name__ == "__main__":
    main()
