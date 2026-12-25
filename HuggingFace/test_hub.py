#!/usr/bin/env python3
"""Offline safety tests for the Hugging Face intake CLI."""
import json
import tempfile
import unittest
from pathlib import Path

from hub import HubError, _repo_id, _safe_target, inspect_repo, write_manifest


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

    def test_manifest_is_persisted_with_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "manifest.json"
            manifest = {
                "schema_version": 1,
                "repo_id": "org/model",
                "revision": "a" * 40,
                "files": [{"path": "config.json", "size": 2, "sha256": None}],
            }
            write_manifest(manifest, output)
            self.assertEqual(json.loads(output.read_text())["revision"], "a" * 40)
            self.assertTrue(output.with_suffix(".json.sha256").is_file())

    def test_inspect_requires_owner_repo_before_network(self):
        with self.assertRaises(HubError):
            inspect_repo("not-a-valid-id")


if __name__ == "__main__":
    unittest.main()
