#!/usr/bin/env python3
"""Move and execute OCI images through the Hugging Face Container Registry.

Requires Docker plus the Hugging Face CLI and hf-containers extension.
All commands are explicit: this tool never builds, pushes, pulls, runs, or
launches paid cloud compute without the matching subcommand being invoked.
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys

IMAGE = re.compile(
    r"^cr\.hf\.co/[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*"
    r"(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}|@sha256:[0-9a-f]{64})$"
)
REPO = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*$")


class ContainerError(RuntimeError):
    pass


def _run(argv: list[str], *, capture: bool = False) -> str:
    try:
        result = subprocess.run(
            argv, check=False, text=True,
            stdout=subprocess.PIPE if capture else None,
            stderr=subprocess.PIPE if capture else None,
        )
    except FileNotFoundError as exc:
        raise ContainerError(f"Required executable not found: {argv[0]}") from exc
    if result.returncode:
        detail = (result.stderr or result.stdout or "").strip() if capture else ""
        raise ContainerError(
            f"Command failed ({result.returncode}): {' '.join(argv)}"
            + (f"\n{detail}" if detail else "")
        )
    return result.stdout.strip() if capture else ""


def _hf() -> str:
    executable = shutil.which("hf")
    if not executable:
        raise ContainerError("Hugging Face CLI 'hf' is required")
    return executable


def _image(value: str) -> str:
    if not IMAGE.fullmatch(value):
        raise ContainerError("Image must be cr.hf.co/owner/name:tag or cr.hf.co/owner/name@sha256:<64 hex>")
    return value


def _repo(value: str) -> str:
    if not REPO.fullmatch(value):
        raise ContainerError("Container repository must be owner/name")
    return value


def create(repo: str, private: bool) -> None:
    argv = [_hf(), "containers", "create", _repo(repo)]
    if private:
        argv.append("--private")
    _run(argv)


def build(image: str, context: str, flavor: str | None) -> None:
    argv = [_hf(), "containers", "build", "-t", _image(image)]
    if flavor:
        argv.extend(["--flavor", flavor])
    argv.append(context)
    _run(argv)


def push(image: str, preserve_digests: bool) -> None:
    argv = [_hf(), "containers", "push"]
    if preserve_digests:
        argv.append("--preserve-digests")
    argv.append(_image(image))
    _run(argv)


def pull(image: str) -> None:
    _run([_hf(), "containers", "pull", _image(image)])


def run_local(image: str, command: list[str]) -> None:
    argv = [_hf(), "containers", "run", "--rm", _image(image)]
    if command:
        argv.extend(["--", *command])
    _run(argv)


def copy(source: str, destination: str, preserve_digests: bool) -> None:
    argv = [_hf(), "containers", "copy"]
    if preserve_digests:
        argv.append("--preserve-digests")
    argv.extend([source, _image(destination)])
    _run(argv)


def inspect(image: str) -> str:
    image = _image(image)
    if shutil.which("docker"):
        return _run(["docker", "buildx", "imagetools", "inspect", image], capture=True)
    if shutil.which("skopeo"):
        return _run(["skopeo", "inspect", f"docker://{image}"], capture=True)
    raise ContainerError("Install Docker buildx or skopeo to inspect remote image manifests")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="operation", required=True)

    p = sub.add_parser("create", help="create a Container Repo before pushing")
    p.add_argument("repo", help="owner/name")
    p.add_argument("--private", action="store_true")

    p = sub.add_parser("build", help="build and publish an OCI image from a build context")
    p.add_argument("image", help="cr.hf.co/owner/name:tag")
    p.add_argument("context", help="local path or supported hf:// build context")
    p.add_argument("--job", action="store_true", help="build remotely using a Hugging Face Job; incurs compute usage")\n    p.add_argument("--flavor", help="remote build Job flavor; requires --job and incurs compute usage")

    p = sub.add_parser("push", help="push a local OCI image")
    p.add_argument("image")
    p.add_argument("--preserve-digests", action="store_true")

    p = sub.add_parser("pull", help="pull an image to this node")
    p.add_argument("image")

    p = sub.add_parser("run", help="run an image locally through hf containers")
    p.add_argument("image")
    p.add_argument("command", nargs=argparse.REMAINDER)

    p = sub.add_parser("copy", help="copy an image from another registry into Hugging Face")
    p.add_argument("source", help="source image reference")
    p.add_argument("destination", help="cr.hf.co/owner/name:tag")
    p.add_argument("--preserve-digests", action="store_true")

    p = sub.add_parser("inspect", help="inspect remote image manifest and digest")
    p.add_argument("image")

    args = parser.parse_args(argv)
    try:
        if args.operation == "create":
            create(args.repo, args.private)
        elif args.operation == "build":
            build(args.image, args.context, args.job, args.flavor)
        elif args.operation == "push":
            push(args.image, args.preserve_digests)
        elif args.operation == "pull":
            pull(args.image)
        elif args.operation == "run":
            command = args.command[1:] if args.command[:1] == ["--"] else args.command
            run_local(args.image, command)
        elif args.operation == "copy":
            copy(args.source, args.destination, args.preserve_digests)
        elif args.operation == "inspect":
            print(inspect(args.image))
        return 0
    except ContainerError as exc:
        print(f"hf-containers: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
