#!/usr/bin/env python3
"""Hugging Face Hub intake: immutable revision manifests and verified file staging.

No third-party dependencies. Uses HF_TOKEN only for authenticated Hub requests.
Does not launch paid Jobs, call hosted inference, execute Spaces, or promote artifacts.
"""
from __future__ import annotations

import argparse
import fnmatch
import hashlib
import json
import os
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path, PurePosixPath

API_ROOT = "https://huggingface.co/api"
HUB_ROOT = "https://huggingface.co"
USER_AGENT = "ma-edge-computing-hf-intake/1.0"
SHA40 = re.compile(r"^[0-9a-f]{40}$")
SHA64 = re.compile(r"^[0-9a-f]{64}$")
MAX_ARTIFACT_BYTES = 1024 * 1024 * 1024 * 1024


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected and urlsplit(req.full_url).netloc != urlsplit(newurl).netloc:
            redirected.remove_header("Authorization")
            redirected.unredirected_hdrs.pop("Authorization", None)
        return redirected


_SAFE_OPENER = urllib.request.build_opener(_SafeRedirect())


class HubError(RuntimeError):
    pass


def _headers() -> dict[str, str]:
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _request(url: str, *, accept: str = "application/json", limit: int = 32 * 1024 * 1024) -> bytes:
    headers = _headers()
    headers["Accept"] = accept
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with _SAFE_OPENER.open(req, timeout=60) as response:
            length = response.headers.get("Content-Length")
            if length and int(length) > limit:
                raise HubError(f"Response exceeds {limit} byte safety limit")
            data = response.read(limit + 1)
            if len(data) > limit:
                raise HubError(f"Response exceeds {limit} byte safety limit")
            return data
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise HubError(f"Hub access denied ({exc.code}); check HF_TOKEN and repository access") from exc
        if exc.code == 404:
            raise HubError("Hub repository or revision not found") from exc
        raise HubError(f"Hub request failed with HTTP {exc.code}") from exc
    except urllib.error.URLError as exc:
        raise HubError(f"Hub network request failed: {exc.reason}") from exc


def _repo_id(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*", value):
        raise HubError("Repository ID must be owner/name")
    return value


def inspect_repo(repo_id: str, revision: str = "main") -> dict:
    repo_id = _repo_id(repo_id)
    if not revision or revision.startswith("-") or "\x00" in revision:
        raise HubError("Invalid revision")
    encoded_repo = urllib.parse.quote(repo_id, safe="/")
    encoded_revision = urllib.parse.quote(revision, safe="")
    url = f"{API_ROOT}/models/{encoded_repo}/revision/{encoded_revision}?blobs=true"
    raw = _request(url)
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HubError("Hub returned invalid JSON metadata") from exc

    resolved = data.get("sha")
    if not isinstance(resolved, str) or not SHA40.fullmatch(resolved):
        raise HubError("Hub did not resolve the requested ref to an immutable commit SHA")

    siblings = data.get("siblings")
    if not isinstance(siblings, list):
        raise HubError("Hub response did not contain a file inventory")

    files = []
    for item in sorted(siblings, key=lambda x: x.get("rfilename", "")):
        path = item.get("rfilename")
        if not isinstance(path, str) or not path or path.startswith("/") or "\\" in path:
            continue
        pure = PurePosixPath(path)
        if any(part in ("", ".", "..") for part in pure.parts):
            continue
        lfs = item.get("lfs") or {}
        oid = lfs.get("sha256") or lfs.get("oid")
        if isinstance(oid, str) and oid.startswith("sha256:"):
            oid = oid.split(":", 1)[1]
        files.append({
            "path": path,
            "size": item.get("size"),
            "sha256": oid if isinstance(oid, str) and SHA64.fullmatch(oid) else None,
            "lfs_size": lfs.get("size"),
        })

    return {
        "schema_version": 1,
        "source": "huggingface.co",
        "repo_type": "model",
        "repo_id": data.get("id") or repo_id,
        "requested_revision": revision,
        "revision": resolved,
        "private": bool(data.get("private", False)),
        "license": (data.get("cardData") or {}).get("license"),
        "pipeline_tag": data.get("pipeline_tag"),
        "library_name": data.get("library_name"),
        "tags": sorted(t for t in data.get("tags", []) if isinstance(t, str)),
        "file_count": len(files),
        "files": files,
    }


def write_manifest(manifest: dict, output: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    output.write_text(payload, encoding="utf-8")
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix(output.suffix + ".sha256").write_text(
        f"{digest}  {output.name}\n", encoding="ascii"
    )


def _safe_target(root: Path, relative: str) -> Path:
    pure = PurePosixPath(relative)
    if pure.is_absolute() or not pure.parts or chr(92) in relative or any(p in ("", ".", "..") for p in pure.parts):
        raise HubError(f"Unsafe artifact path: {relative!r}")
    target = root.joinpath(*pure.parts)
    resolved_root = root.resolve()
    resolved_target = target.resolve()
    if resolved_root != resolved_target and resolved_root not in resolved_target.parents:
        raise HubError(f"Artifact path escapes staging directory: {relative}")
    return target


def stage_files(manifest_path: Path, output_dir: Path, patterns: list[str]) -> list[dict]:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    repo_id = _repo_id(manifest.get("repo_id", ""))
    revision = manifest.get("revision")
    if not isinstance(revision, str) or not SHA40.fullmatch(revision):
        raise HubError("Manifest must contain an immutable 40-character revision")
    entries = manifest.get("files")
    if not isinstance(entries, list):
        raise HubError("Manifest has no file inventory")
    selected = [entry for entry in entries if isinstance(entry, dict)
                and isinstance(entry.get("path"), str)
                and any(fnmatch.fnmatchcase(entry["path"], p) for p in patterns)]
    if not selected:
        raise HubError("No manifest files matched the requested --include pattern(s)")
    output_dir.mkdir(parents=True, exist_ok=True)
    results = []
    for entry in selected:
        relative = entry["path"]
        target = _safe_target(output_dir, relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f"{HUB_ROOT}/{urllib.parse.quote(repo_id, safe='/')}/resolve/{revision}/{urllib.parse.quote(relative, safe='/')}"
        headers = _headers()
        headers["Accept"] = "application/octet-stream"
        req = urllib.request.Request(url, headers=headers, method="GET")
        expected_size, expected_hash = entry.get("size"), entry.get("sha256")
        if expected_hash is not None and (not isinstance(expected_hash, str) or not SHA64.fullmatch(expected_hash)):
            raise HubError(f"Invalid SHA-256 in manifest for {relative}")
        fd, temp_name = tempfile.mkstemp(prefix=".hf-stage-", dir=str(target.parent))
        digest, total = hashlib.sha256(), 0
        try:
            with os.fdopen(fd, "wb") as stream, _SAFE_OPENER.open(req, timeout=120) as response:
                declared = response.headers.get("Content-Length")
                if declared and expected_size is not None and int(declared) != expected_size:
                    raise HubError(f"Hub size mismatch for {relative}: expected {expected_size}, got {declared}")
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_ARTIFACT_BYTES:
                        raise HubError(f"Artifact exceeds {MAX_ARTIFACT_BYTES} byte staging limit: {relative}")
                    if isinstance(expected_size, int) and total > expected_size:
                        raise HubError(f"Downloaded more than manifest size for {relative}")
                    digest.update(chunk)
                    stream.write(chunk)
                stream.flush()
                os.fsync(stream.fileno())
            actual = digest.hexdigest()
            if isinstance(expected_size, int) and total != expected_size:
                raise HubError(f"Size mismatch for {relative}: expected {expected_size}, got {total}")
            if expected_hash and actual != expected_hash:
                raise HubError(f"SHA-256 mismatch for {relative}: expected {expected_hash}, got {actual}")
            os.replace(temp_name, target)
            results.append({"path": relative, "bytes": total, "sha256": actual, "staged": str(target)})
        except urllib.error.HTTPError as exc:
            raise HubError(f"Hub download failed for {relative}: HTTP {exc.code}") from exc
        except urllib.error.URLError as exc:
            raise HubError(f"Hub download failed for {relative}: {exc.reason}") from exc
        finally:
            if os.path.exists(temp_name):
                os.unlink(temp_name)
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    inspect = sub.add_parser("inspect", help="resolve a Hub ref and write a pinned artifact manifest")
    inspect.add_argument("repo_id", help="Hugging Face model repository, owner/name")
    inspect.add_argument("--revision", default="main", help="branch, tag, or commit to resolve")
    inspect.add_argument("--output", type=Path, required=True, help="manifest JSON output path")
    stage = sub.add_parser("stage", help="stage selected files from a pinned manifest and verify hashes")
    stage.add_argument("manifest", type=Path)
    stage.add_argument("--output-dir", type=Path, required=True)
    stage.add_argument("--include", action="append", required=True,
                       help="explicit file glob; repeat to select multiple paths")
    args = parser.parse_args(argv)
    try:
        if args.command == "inspect":
            manifest = inspect_repo(args.repo_id, args.revision)
            write_manifest(manifest, args.output)
            print(json.dumps({
                "repo_id": manifest["repo_id"], "revision": manifest["revision"],
                "file_count": manifest["file_count"], "manifest": str(args.output),
                "manifest_sha256": hashlib.sha256(args.output.read_bytes()).hexdigest(),
            }, indent=2))
        else:
            results = stage_files(args.manifest, args.output_dir, args.include)
            print(json.dumps({"staged_count": len(results), "files": results}, indent=2))
        return 0
    except (HubError, OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"hf-intake: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
