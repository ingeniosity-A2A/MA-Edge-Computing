#!/usr/bin/env python3
"""Offline safety tests for the Hugging Face OCI image controller."""
import unittest
from unittest.mock import patch

import containers


class ContainerControllerTests(unittest.TestCase):
    def test_accepts_tag_and_digest_references(self):
        self.assertEqual(containers._image("cr.hf.co/ava007/runtime:v1"), "cr.hf.co/ava007/runtime:v1")
        self.assertEqual(containers._image("cr.hf.co/ava007/runtime@sha256:" + "a" * 64),
                         "cr.hf.co/ava007/runtime@sha256:" + "a" * 64)

    def test_rejects_unpinned_or_non_hf_registry_references(self):
        for value in ("ava007/runtime:v1", "cr.hf.co/ava007/runtime", "https://cr.hf.co/a/b:v1",
                      "cr.hf.co/a/b:tag with spaces", "cr.hf.co/a/b@sha256:bad"):
            with self.subTest(value=value), self.assertRaises(containers.ContainerError):
                containers._image(value)

    def test_repo_id_validation(self):
        self.assertEqual(containers._repo("ava007/runtime"), "ava007/runtime")
        for value in ("runtime", "../runtime/name", "a/b/c"):
            with self.subTest(value=value), self.assertRaises(containers.ContainerError):
                containers._repo(value)

    def test_pull_uses_hf_container_registry_client(self):
        with patch.object(containers, "_hf", return_value="/usr/bin/hf"), \
             patch.object(containers, "_run") as run:
            containers.pull("cr.hf.co/ava007/runtime:v1")
        run.assert_called_once_with(["/usr/bin/hf", "containers", "pull", "cr.hf.co/ava007/runtime:v1"])

    def test_remote_build_flavor_requires_explicit_job(self):\n        with self.assertRaisesRegex(containers.ContainerError, "requires --job"):\n            containers.build("cr.hf.co/ava007/runtime:v1", ".", False, "cpu-basic")\n\n    def test_build_flavor_is_explicit(self):
        with patch.object(containers, "_hf", return_value="/usr/bin/hf"), \
             patch.object(containers, "_run") as run:
            containers.build("cr.hf.co/ava007/runtime:v1", ".", True, "cpu-basic")
        run.assert_called_once_with([
            "/usr/bin/hf", "containers", "build", "-t",
            "--job", "-t", "cr.hf.co/ava007/runtime:v1", "--flavor", "cpu-basic", "."
        ])


if __name__ == "__main__":
    unittest.main()
