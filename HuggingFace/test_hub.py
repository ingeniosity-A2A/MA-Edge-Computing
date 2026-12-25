#!/usr/bin/env python3
"""Offline tests for the Hugging Face intelligence supply-chain CLI."""
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import hub
from hub import (
    HubError, _repo_id, _safe_target, inspect_repo, search_hub,
    stage_files, verify_manifest_file, write_manifest, _artifact_url,
)


class FakeResponse:
    def __init__(self, payload: bytes):
        self.payload = payload
        self.offset = 0
        self.headers = {"Content-Length": str(len(payload))}

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self, size=-1):
        if size < 0:
            size = len(self.payload) - self.offset
        chunk = self.payload[self.offset:self.offset + size]
        self.offset += len(chunk)
        return chunk


class FakeOpener:
    def __init__(self, payload: bytes):
        self.payload = payload
        self.urls = []

    def open(self, request, timeout=60):
        self.urls.append(request.full_url)
        return FakeResponse(self.payload)


class HubIntakeTests(unittest.TestCase):
    def test_accepts_owner_repo(self):
        self.assertEqual(_repo_id("nvidia/Nemotron-Labs-Audex-2B"), "nvidia/Nemotron-Labs-Audex-2B")

    def test_rejects_malformed_repo_ids(self):
        for value in ("", "owner", "../repo/name", "owner/name/extra", "owner name/repo"):
            with self.subTest(value=value), self.assertRaises(HubError):
                _repo_id(value)

    def test_rejects_path_traversal(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for value in ("../escape", "/absolute", "a/../../escape", "a\\..\\escape"):
                with self.subTest(value=value), self.assertRaises(HubError):
                    _safe_target(root, value)

    def test_manifest_is_persisted_and_checksum_verified(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "manifest.json"
            manifest = {
                "schema_version": 2, "repo_type": "dataset", "repo_id": "org/data",
                "revision": "a" * 40,
                "files": [{"path": "data/train.jsonl", "size": 2, "sha256": None}],
            }
            write_manifest(manifest, output)
            self.assertEqual(json.loads(output.read_text())["revision"], "a" * 40)
            self.assertEqual(len(verify_manifest_file(output)), 64)
            output.write_text("{}")
            with self.assertRaisesRegex(HubError, "checksum mismatch"):
                verify_manifest_file(output)

    def test_missing_manifest_sidecar_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "manifest.json"
            path.write_text("{}")
            with self.assertRaisesRegex(HubError, "sidecar is missing"):
                verify_manifest_file(path)

    def test_inspect_supports_all_hub_repo_types_and_pins_sha(self):
        payload = {
            "id": "org/sample-data", "sha": "b" * 40, "private": False,
            "tags": ["task_categories:text-classification", "license:mit"],
            "cardData": {"license": "mit"}, "siblings": [
                {"rfilename": "data/train.jsonl", "size": 12,
                 "blobId": "c" * 40, "lfs": None}
            ],
        }
        for repo_type, endpoint in (("model", "/api/models/"), ("dataset", "/api/datasets/"), ("space", "/api/spaces/")):
            with self.subTest(repo_type=repo_type), patch.object(hub, "_request", return_value=json.dumps(payload).encode()) as request:
                manifest = inspect_repo("org/sample-data", "main", repo_type)
                self.assertEqual(manifest["repo_type"], repo_type)
                self.assertEqual(manifest["revision"], "b" * 40)
                self.assertEqual(manifest["files"][0]["blob_id"], "c" * 40)
                self.assertIn(endpoint, request.call_args.args[0])

    def test_artifact_urls_use_correct_repo_type_prefixes(self):
        base = {"repo_id": "org/repo", "revision": "a" * 40}
        self.assertIn("/org/repo/resolve/", _artifact_url({**base, "repo_type": "model"}, "config.json"))
        self.assertIn("/datasets/org/repo/resolve/", _artifact_url({**base, "repo_type": "dataset"}, "data.jsonl"))
        self.assertIn("/spaces/org/repo/resolve/", _artifact_url({**base, "repo_type": "space"}, "app.py"))

    def test_catalog_search_supports_datasets_and_filters_shape(self):
        payload = [{"id": "org/corpus", "sha": "d" * 40, "downloads": 42, "likes": 3,
                    "tags": ["language:en"], "pipeline_tag": None}]
        with patch.object(hub, "_request", return_value=json.dumps(payload).encode()) as request:
            result = search_hub("dataset", "corpus", 5)
        self.assertEqual(result[0]["repo_type"], "dataset")
        self.assertEqual(result[0]["repo_id"], "org/corpus")
        self.assertIn("/api/datasets?", request.call_args.args[0])
        with self.assertRaises(HubError):
            search_hub("dataset", "corpus", 101)

    def test_staging_verifies_size_and_sha256(self):
        payload = b'{"ok":true}\n'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path = root / "manifest.json"
            manifest = {
                "schema_version": 2, "repo_type": "dataset", "repo_id": "org/corpus",
                "revision": "e" * 40,
                "files": [{"path": "data/train.jsonl", "size": len(payload),
                           "sha256": hashlib.sha256(payload).hexdigest(), "blob_id": None}],
            }
            write_manifest(manifest, manifest_path)
            fake = FakeOpener(payload)
            with patch.object(hub, "_SAFE_OPENER", fake):
                results = stage_files(manifest_path, root / "stage", ["data/*.jsonl"])
            staged = root / "stage/data/train.jsonl"
            self.assertEqual(staged.read_bytes(), payload)
            self.assertEqual(results[0]["bytes"], len(payload))
            self.assertIn("/datasets/org/corpus/resolve/", fake.urls[0])

    def test_staging_rejects_hash_mismatch_without_replacing_target(self):
        payload = b"untrusted"
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path = root / "manifest.json"
            write_manifest({
                "schema_version": 2, "repo_type": "model", "repo_id": "org/model",
                "revision": "f" * 40,
                "files": [{"path": "weights.bin", "size": len(payload),
                           "sha256": "0" * 64, "blob_id": None}],
            }, manifest_path)
            fake = FakeOpener(payload)
            with patch.object(hub, "_SAFE_OPENER", fake):
                with self.assertRaisesRegex(HubError, "SHA-256 mismatch"):
                    stage_files(manifest_path, root / "stage", ["*.bin"])
            self.assertFalse((root / "stage/weights.bin").exists())

    def test_manifest_rejects_path_traversal_before_download(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest_path = root / "manifest.json"
            write_manifest({
                "schema_version": 2, "repo_type": "model", "repo_id": "org/model",
                "revision": "1" * 40,
                "files": [{"path": "../outside", "size": 0, "sha256": None}],
            }, manifest_path)
            with self.assertRaisesRegex(HubError, "Unsafe artifact path"):
                stage_files(manifest_path, root / "stage", ["*"])

    def test_inspect_rejects_invalid_repo_before_network(self):
        with patch.object(hub, "_request") as request:
            with self.assertRaises(HubError):
                inspect_repo("not-a-valid-id")
            request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
