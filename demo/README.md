# Demo video rig

Records the Chrome Web Store demo (`repolyze-demo.mp4`, 1080p, ~42s) from the real extension code.

- `www/stage.html` is the recording stage: a fake browser window with a GitHub screenshot on the left, the real `sidepanel.html` and `map.html` in frames, a scripted cursor, camera zooms and captions.
- `shim.js` stands in for `chrome.*` so extension pages run as normal pages (`www/ext` links to the repo root).
- `lib.js` serves `www/`, launches your installed Chrome via Puppeteer, and answers GitHub requests from `cache/` (first fetched live with your `gh` login, then replayed, so every take is identical).
- `record.js` is the script, scene by scene. `cast.js` captures frames at full resolution.

Needs: Google Chrome, `gh` signed in, and an ffmpeg with libx264 (Homebrew's).

    npm install
    npm run shots    # GitHub page backdrops
    npm run warm     # dry run, fills cache/
    npm run record   # writes repolyze-demo.mp4

Leave `demo/` out of the store zip.
