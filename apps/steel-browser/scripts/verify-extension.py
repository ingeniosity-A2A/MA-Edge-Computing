#!/usr/bin/env python3
"""Static contract verifier for extensions/steel-custom-ui."""
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

EXT_DIR = Path(__file__).resolve().parent.parent / "extensions" / "steel-custom-ui"
FROZEN = Path(__file__).resolve().parent.parent / "FROZEN-UI.sha256"
REQUIRED = [
    "manifest.json",
    "background.js",
    "newtab.html",
    "newtab.css",
    "newtab.js",
    "sidepanel.html",
    "sidepanel.js",
]

VOID_TAGS = {"area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"}

class IdParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.dup_ids = []
        self.stack = []
        self.errors = []
    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if "id" in d:
            if d["id"] in self.ids:
                self.dup_ids.append(d["id"])
            self.ids.add(d["id"])
        if tag not in VOID_TAGS:
            self.stack.append((tag, self.getpos()[0]))
    def handle_startendtag(self, tag, attrs):
        d = dict(attrs)
        if "id" in d:
            if d["id"] in self.ids:
                self.dup_ids.append(d["id"])
            self.ids.add(d["id"])
    def handle_endtag(self, tag):
        if tag in VOID_TAGS:
            return
        if not self.stack:
            self.errors.append(f"Unexpected </{tag}> at line {self.getpos()[0]}")
            return
        top, ln = self.stack[-1]
        if top == tag:
            self.stack.pop()
        else:
            self.errors.append(f"Mismatched </{tag}> at line {self.getpos()[0]} (expected </{top}> from {ln})")

def check_frozen() -> int:
    """Fail if the frozen UI files drifted from FROZEN-UI.sha256."""
    if not FROZEN.is_file():
        return 0
    import hashlib

    expected = {}
    for line in FROZEN.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        digest, name = line.split(None, 1)
        expected[name.strip()] = digest.lower()

    drift = []
    for name, digest in expected.items():
        p = EXT_DIR / name
        if not p.is_file():
            drift.append(f"missing {name}")
            continue
        actual = hashlib.sha256(p.read_bytes()).hexdigest()
        if actual != digest:
            drift.append(f"{name} changed (expected {digest[:12]}, got {actual[:12]})")

    if drift:
        print("FAIL: frozen UI drift: " + "; ".join(drift), file=sys.stderr)
        print("These 7 files are frozen. Do not regenerate or restyle them.",
              file=sys.stderr)
        print("See FROZEN-UI.md.", file=sys.stderr)
        return 1
    return 0


def main() -> int:
    for fname in REQUIRED:
        p = EXT_DIR / fname
        if not p.is_file():
            print(f"FAIL: missing {p}", file=sys.stderr)
            return 1

    if check_frozen():
        return 1

    manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
    assert manifest.get("manifest_version") == 3, "manifest_version must be 3"
    assert manifest.get("chrome_url_overrides", {}).get("newtab") == "newtab.html"
    assert manifest.get("side_panel", {}).get("default_path") == "sidepanel.html"
    assert "sidePanel" in manifest.get("permissions", [])

    # MV3 CSP: zero inline <script> tags
    for html_name, js_name in [("newtab.html", "newtab.js"), ("sidepanel.html", "sidepanel.js")]:
        html = (EXT_DIR / html_name).read_text(encoding="utf-8")
        js = (EXT_DIR / js_name).read_text(encoding="utf-8")
        assert not re.search(r"<script(?![^>]*\bsrc=)[^>]*>", html, re.I), f"Inline <script> in {html_name}"
        assert "cdn." not in html and "cdn." not in js, f"CDN reference in {html_name}/{js_name}"
        parser = IdParser()
        parser.feed(html)
        assert not parser.dup_ids, f"Duplicate IDs in {html_name}: {parser.dup_ids}"
        assert not parser.errors and not parser.stack, f"HTML errors in {html_name}: {parser.errors} {parser.stack}"
        missing = set(re.findall(r"getElementById\(\s*['\"]([^'\"]+)['\"]\s*\)", js)) - parser.ids
        assert not missing, f"Missing DOM IDs referenced in {js_name}: {missing}"

    # Blink :has() & universal '*' selector guard
    css = (EXT_DIR / "newtab.css").read_text(encoding="utf-8")
    css_nc = re.sub(r"/\*[\s\S]*?\*/", "", css)
    assert ":has(" not in css_nc, ":has() rule found in newtab.css"
    sel_only = re.sub(r"\{[^{}]*\}", "\n", re.sub(r"\{[^{}]*\}", "\n", css_nc))
    for line in sel_only.splitlines():
        if "*" in line:
            assert line.strip().startswith("@supports"), f"Universal * selector found: {line}"

    print(f"OK: verified {len(REQUIRED)} MV3 extension files in {EXT_DIR}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
