#!/usr/bin/env python3
"""Hugging Face intelligence supply-chain intake.

Catalogs models, datasets, and Spaces; pins immutable revisions; records artifact
provenance; and stages explicitly selected files with integrity checks.

Standard-library only. No hosted inference, Spaces execution, paid Jobs,
quantization, or deployment is triggered by this CLI.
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
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

API_ROOT = "https://huggingface.co/api"
HUB_ROOT = "https://huggingface.co"
USER_AGENT = "ma-edge-computing-hf-intake/2.0"
SHA1 = re.compile(r"^[0-9a-f]{40}$")
SHA256 = re.compile(r"^[0-9a-f]{64}$")
MAX_ARTIFACT_BYTES = 1024 * 1024 * 1024 * 1024
MAX_JSON_BYTES = 32 * 1024 * 1024
REPO_TYPES = {"model": "models", "dataset": "datasets", "space": "spaces"}


class HubError(RuntimeError):
    pass


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected and urlsplit(req.full_url).netloc != urlsplit(newurl).netloc:
            redirected.remove_header("Authorization")
            redirected.unredirected_hdrs.pop("Authorization", None)
        return redirected


_SAFE_OPENER = urllib.request.build_opener(_SafeRedirect)


def _headers(accept: str = "application/json") -> dict[str, str]:
    headers = {"User-Agent": USER_AGENT, "Accept": accept}
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _request(url: str, *, accept: str = "application/json", limit: int = MAX_JSON_BYTES) -> bytes:
    req = urllib.request.Request(url, headers=_headers(accept), method="GET")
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
            raise HubError("Hub repository, revision, or resource not found") from exc
        raise HubError(f"Hub request failed with HTTP {exc.code}") from exc
    except urllib.error.URLError as exc:
        raise HubError(f"Hub network request failed: {exc.reason}") from exc


def _repo_id(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*", value
    ):
        raise HubError("Repository ID must be owner/name")
    return value


def _repo_type(value: str) -> str:
    if value not in REPO_TYPES:
        raise HubError(f"Unsupported repository type: {value}")
    return value


def search_hub(repo_type: str, query: str, limit: int = 20) -> list[dict]:
    repo_type = _repo_type(repo_type)
    if not isinstance(limit, int) or not 1 <= limit <= 100:
        raise HubError("Search limit must be between 1 and 100")
    params = urllib.parse.urlencode({"search": query, "limit": limit, "full": "true"})
    url = f"{API_ROOT}/{REPO_TYPES[repo_type]}?{params}"
    try:
        data = json.loads(_request(url))
    except json.JSONDecodeError as exc:
        raise HubError("Hub returned invalid catalog JSON") from exc
    if not isinstance(data, list):
        raise HubError("Hub catalog response was not a list")
    results = []
    for item in data:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            continue
        results.append({
            "repo_type": repo_type,
            "repo_id": item["id"],
            "revision": item.get("sha"),
            "downloads": item.get("downloads"),
            "likes": item.get("likes"),
            "pipeline_tag": item.get("pipeline_tag"),
            "library_name": item.get("library_name"),
            "gated": item.get("gated"),
            "private": item.get("private"),
            "last_modified": item.get("lastModified"),
            "tags": sorted(t for t in item.get("tags", []) if isinstance(t, str)),
        })
    return results


def inspect_repo(repo_id: str, revision: str = "main", repo_type: str = "model") -> dict:
    repo_id = _repo_id(repo_id)
    repo_type = _repo_type(repo_type)
    if not isinstance(revision, str) or not revision or revision.startswith("-") or "\x00" in revision:
        raise HubError("Invalid revision")
    encoded_repo = urllib.parse.quote(repo_id, safe="/")
    encoded_revision = urllib.parse.quote(revision, safe="")
    url = f"{API_ROOT}/{REPO_TYPES[repo_type]}/{encoded_repo}/revision/{encoded_revision}?blobs=true"
    try:
        data = json.loads(_request(url))
    except json.JSONDecodeError as exc:
        raise HubError("Hub returned invalid repository JSON") from exc
    resolved = data.get("sha") if isinstance(data, dict) else None
    if not isinstance(resolved, str) or not SHA1.fullmatch(resolved):
        raise HubError("Hub did not resolve the requested ref to an immutable commit SHA")
    siblings = data.get("siblings")
    if not isinstance(siblings, list):
        raise HubError("Hub response did not contain a file inventory")

    files = []
    for item in sorted(siblings, key=lambda x: x.get("rfilename", "") if isinstance(x, dict) else ""):
        if not isinstance(item, dict):
            continue
        path = item.get("rfilename")
        if not isinstance(path, str) or not path or path.startswith("/") or "\\" in path:
            continue
        pure = PurePosixPath(path)
        if any(part in ("", ".", "..") for part in pure.parts):
            continue
        lfs = item.get("lfs") or {}
        lfs_oid = lfs.get("sha256") or lfs.get("oid") if isinstance(lfs, dict) else None
        if isinstance(lfs_oid, str) and lfs_oid.startswith("sha256:"):
            lfs_oid = lfs_oid.split(":", 1)[1]
        blob_id = item.get("blobId") or item.get("blob_id")
        files.append({
            "path": path,
            "size": item.get("size"),
            "sha256": lfs_oid if isinstance(lfs_oid, str) and SHA256.fullmatch(lfs_oid) else None,
            "blob_id": blob_id if isinstance(blob_id, str) and SHA1.fullmatch(blob_id) else None,
            "lfs_size": lfs.get("size") if isinstance(lfs, dict) else None,
        })

    card = data.get("cardData") if isinstance(data.get("cardData"), dict) else {}
    return {
        "schema_version": 2,
        "source": "huggingface.co",
        "repo_type": repo_type,
        "repo_id": data.get("id") or repo_id,
        "requested_revision": revision,
        "revision": resolved,
        "private": bool(data.get("private", False)),
        "gated": data.get("gated"),
        "license": card.get("license"),
        "pipeline_tag": data.get("pipeline_tag"),
        "library_name": data.get("library_name"),
        "downloads": data.get("downloads"),
        "likes": data.get("likes"),
        "last_modified": data.get("lastModified"),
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


def verify_manifest_file(path: Path) -> str:
    sidecar = path.with_suffix(path.suffix + ".sha256")
    if not sidecar.is_file():
        raise HubError(f"Manifest checksum sidecar is missing: {sidecar}")
    fields = sidecar.read_text(encoding="ascii").strip().split()
    if len(fields) != 2 or not SHA256.fullmatch(fields[0]):
        raise HubError("Malformed manifest checksum sidecar")
    actual = hashlib.sha256(path.read_bytes()).hexdigest()
    if actual != fields[0]:
        raise HubError("Manifest SHA-256 checksum mismatch")
    return actual


def _safe_target(root: Path, relative: str) -> Path:
    pure = PurePosixPath(relative)
    if pure.is_absolute() or not pure.parts or "\\" in relative or any(
        p in ("", ".", "..") for p in pure.parts
    ):
        raise HubError(f"Unsafe artifact path: {relative!r}")
    target = root.joinpath(*pure.parts)
    resolved_root = root.resolve()
    resolved_target = target.resolve()
    if resolved_root != resolved_target and resolved_root not in resolved_target.parents:
        raise HubError(f"Artifact path escapes staging directory: {relative}")
    return target


def _load_manifest(path: Path) -> dict:
    verify_manifest_file(path)
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise HubError("Manifest contains invalid JSON") from exc
    if not isinstance(manifest, dict) or manifest.get("schema_version") not in (1, 2):
        raise HubError("Unsupported manifest schema")
    _repo_id(manifest.get("repo_id", ""))
    _repo_type(manifest.get("repo_type", "model"))
    if not isinstance(manifest.get("revision"), str) or not SHA1.fullmatch(manifest["revision"]):
        raise HubError("Manifest must contain an immutable 40-character revision")
    if not isinstance(manifest.get("files"), list):
        raise HubError("Manifest has no file inventory")
    return manifest


def _artifact_url(manifest: dict, relative: str) -> str:
    repo_type = _repo_type(manifest.get("repo_type", "model"))
    prefix = {"model": "", "dataset": "datasets/", "space": "spaces/"}[repo_type]
    repo_id = urllib.parse.quote(_repo_id(manifest["repo_id"]), safe="/")
    revision = urllib.parse.quote(manifest["revision"], safe="")
    file_path = urllib.parse.quote(relative, safe="/")
    return f"{HUB_ROOT}/{prefix}{repo_id}/resolve/{revision}/{file_path}"


def _git_blob_sha1(path: Path) -> str:
    data = path.read_bytes()
    header = f"blob {len(data)}\\0".encode("ascii")
    return hashlib.sha1(header + data).hexdigest()


def stage_files(manifest_path: Path, output_dir: Path, patterns: list[str]) -> list[dict]:
    manifest = _load_manifest(manifest_path)
    selected = [
        entry for entry in manifest["files"]
        if isinstance(entry, dict) and isinstance(entry.get("path"), str)
        and any(fnmatch.fnmatchcase(entry["path"], pattern) for pattern in patterns)
    ]
    if not selected:
        raise HubError("No manifest files matched the requested --include pattern(s)")
    output_dir.mkdir(parents=True, exist_ok=True)
    results = []
    for entry in selected:
        relative = entry["path"]
        target = _safe_target(output_dir, relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        url = _artifact_url(manifest, relative)
        headers = _headers("application/octet-stream")
        req = urllib.request.Request(url, headers=headers, method="GET")
        expected_size = entry.get("size")
        expected_hash = entry.get("sha256")
        expected_blob = entry.get("blob_id")
        if expected_hash is not None and (not isinstance(expected_hash, str) or not SHA256.fullmatch(expected_hash)):
            raise HubError(f"Invalid SHA-256 in manifest for {relative}")
        if expected_blob is not None and (not isinstance(expected_blob, str) or not SHA1.fullmatch(expected_blob)):
            raise HubError(f"Invalid Git blob ID in manifest for {relative}")
        if expected_size is not None and (not isinstance(expected_size, int) or expected_size < 0):
            raise HubError(f"Invalid file size in manifest for {relative}")
        fd, temp_name = tempfile.mkstemp(prefix=".hf-stage-", dir=str(target.parent))
        digest, total = hashlib.sha256(), 0
        blob_hash = hashlib.sha1()
        try:
            with os.fdopen(fd, "wb") as stream, _SAFE_OPENER.open(req, timeout=120) as response:
                declared = response.headers.get("Content-Length")
                if declared and expected_size is not None and int(declared) != expected_size:
                    raise HubError(f"Hub size mismatch for {relative}: expected {expected_size}, got {declared}")
                if expected_blob:
                    blob_hash.update(f"blob {expected_size}\\0".encode("ascii"))
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_ARTIFACT_BYTES:
                        raise HubError(f"Artifact exceeds {MAX_ARTIFACT_BYTES} byte staging limit: {relative}")
                    if expected_size is not None and total > expected_size:
                        raise HubError(f"Downloaded more than manifest size for {relative}")
                    digest.update(chunk)
                    if expected_blob:
                        blob_hash.update(chunk)
                    stream.write(chunk)
                stream.flush()
                os.fsync(stream.fileno())
            actual = digest.hexdigest()
            if expected_size is not None and total != expected_size:
                raise HubError(f"Size mismatch for {relative}: expected {expected_size}, got {total}")
            if expected_hash and actual != expected_hash:
                raise HubError(f"SHA-256 mismatch for {relative}: expected {expected_hash}, got {actual}")
            actual_blob = blob_hash.hexdigest() if expected_blob else None
            if expected_blob and actual_blob != expected_blob:
                raise HubError(f"Git blob SHA-1 mismatch for {relative}: expected {expected_blob}, got {actual_blob}")
            os.replace(temp_name, target)
            results.append({
                "path": relative, "bytes": total, "sha256": actual,
                "blob_id_verified": bool(expected_blob), "staged": str(target),
            })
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

    search = sub.add_parser("search", help="search models, datasets, or Spaces")
    search.add_argument("--type", choices=tuple(REPO_TYPES), default="model")
    search.add_argument("--query", default="")
    search.add_argument("--limit", type=int, default=20)

    inspect = sub.add_parser("inspect", help="resolve a repository ref and write a pinned provenance manifest")
    inspect.add_argument("repo_id", help="Hugging Face repository ID, owner/name")
    inspect.add_argument("--type", choices=tuple(REPO_TYPES), default="model")
    inspect.add_argument("--revision", default="main", help="branch, tag, or commit to resolve")
    inspect.add_argument("--output", type=Path, required=True, help="manifest JSON output path")

    verify = sub.add_parser("verify", help="verify a manifest and its checksum sidecar")
    verify.add_argument("manifest", type=Path)

    stage = sub.add_parser("stage", help="stage selected files from a pinned manifest")
    stage.add_argument("manifest", type=Path)
    stage.add_argument("--output-dir", type=Path, required=True)
    stage.add_argument("--include", action="append", required=True,
                       help="explicit file glob; repeat to select multiple paths")

    args = parser.parse_args(argv)
    try:
        if args.command == "search":
            print(json.dumps({"results": search_hub(args.type, args.query, args.limit)}, indent=2))
        elif args.command == "inspect":
            manifest = inspect_repo(args.repo_id, args.revision, args.type)
            write_manifest(manifest, args.output)
            print(json.dumps({
                "repo_type": manifest["repo_type"], "repo_id": manifest["repo_id"],
                "revision": manifest["revision"], "file_count": manifest["file_count"],
                "manifest": str(args.output), "manifest_sha256": verify_manifest_file(args.output),
            }, indent=2))
        elif args.command == "verify":
            manifest = _load_manifest(args.manifest)
            print(json.dumps({
                "valid": True, "repo_type": manifest.get("repo_type", "model"),
                "repo_id": manifest["repo_id"], "revision": manifest["revision"],
                "file_count": len(manifest["files"]),
                "manifest_sha256": verify_manifest_file(args.manifest),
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
