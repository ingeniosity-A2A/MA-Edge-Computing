# FROZEN UI — do not regenerate (updated 2026-12-05)

The seven files in `extensions/steel-custom-ui/` are hand-built, hand-edited
assets. They are not generated from a description, a screenshot, or a prompt.

```
manifest.json  background.js  newtab.html  newtab.css
newtab.js      sidepanel.html  sidepanel.js
```

Rules:

- Do not rewrite, restyle, reformat, minify, or "clean up" these files.
- Do not recreate them from memory when they are missing. Ask for the archive
  or the path instead.
- Integrate only the files the author provides, byte-for-byte.
- Stream wiring is additive: a separate adapter that reads the Exoskeleton
  gateway and calls `window.AVA007` / `window.NemotronDiarizer.feedLogits`.
  It must not edit the HTML, CSS, or SVG.
- `scripts/verify-extension.py` enforces `FROZEN-UI.sha256`. A mismatch fails
  the check. If the author intentionally changes a file, refresh the hashes
  with:

  ```sh
  (cd extensions/steel-custom-ui && sha256sum \
    manifest.json background.js newtab.html newtab.css \
    newtab.js sidepanel.html sidepanel.js) > FROZEN-UI.sha256
  ```

## Provenance (verified 2026-12-05)

This manifest is current, not a carry-over from an earlier build:

- Source archive: `steel-ava007-browser-repo (1).zip` at the repository root,
  committed in `000cc05` (`Broswer files`). The files were extracted from
  `api/extensions/steel-custom-ui/`.
- Five files are byte-identical to that archive: `background.js`,
  `newtab.html`, `newtab.css`, `sidepanel.html`, `sidepanel.js`.
- `manifest.json` and `newtab.js` differ only by the two additions below.
- `FROZEN-UI.sha256` was regenerated on 2026-12-05 after those additions, and
  `scripts/verify-extension.py` passes against this tree.

## Permitted wiring edits (2026-12-05)

Two additive edits wire the live Exoskeleton stream, and the hashes were
refreshed deliberately:

- `manifest.json` — added `host_permissions` for
  `https://ingeniosity.tech/*` and `https://*.ingeniosity.tech/*` so the
  extension page may fetch the gateway.
- `newtab.js` — appended a loader for `exo-stream.js` after the existing IIFE.
  Nothing else in the file changed.
- `exo-stream.js` — new, separate adapter. It is not one of the frozen seven.

The HTML, CSS, speakers, wave and dock are byte-unchanged.
