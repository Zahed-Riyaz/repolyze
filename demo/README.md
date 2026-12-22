# Demo video rig

Records the Chrome Web Store demo (`repolyze-demo.mp4`, 1080p, ~60s) from the real extension code.

- `www/stage.html` is the recording stage: a fake browser window with a GitHub screenshot on the left, the real `sidepanel.html` and `map.html` in frames, a scripted cursor, camera zooms and captions.
- `shim.js` stands in for `chrome.*` so extension pages run as normal pages (`www/ext` links to `extension/`).
- `lib.js` serves `www/`, launches your installed Chrome via Puppeteer, and answers GitHub requests from `cache/` (first fetched live with your `gh` login, then replayed, so every take is identical).
- `www/replies.json` holds the answer Ask shows: a real one, saved by the answer eval from the same question, code and model. `shim.js` streams it back faster than it was written, and refuses any other AI request. The panel does its own file reading and citation checks; the run prints what it read.
- `sfx.py` makes every sound effect from scratch (nothing to license) and places each at the moment the stage logged it (`frames/events.json`). `python3 sfx.py` redoes the sound without recording again. Needs numpy.
- `record.js` is the script, scene by scene. `cast.js` captures frames at full resolution.

Needs: Google Chrome, `gh` signed in, and an ffmpeg with libx264 (Homebrew's).

    npm install
    npm run shots    # GitHub page backdrops
    npm run warm     # dry run, fills cache/ (SNAP=<folder> saves a still per scene)
    npm run record   # writes repolyze-demo.mp4

`npm run store` draws the store's screenshots and promo tiles from the same setup into `../store/` (needs Python with Pillow).

Leave `demo/` out of the store zip.
