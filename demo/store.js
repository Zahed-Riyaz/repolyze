// Chrome Web Store images from the real extension → ../store/ (npm run store)
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const { serve, launch } = require("./lib");
const OUT = path.join(__dirname, "..", "store");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const brand = `<div class="brand"><img src="ext/icons/logo.png">Repolyze</div>`;
const side = (h1, p) => `<div class="txt" style="left:64px;top:0;width:560px;height:800px;gap:26px">${brand}<h1 style="font-size:58px">${h1}</h1><p style="font-size:23px">${p}</p></div>`;
const PANEL = { x: 690, y: 56, w: 430, h: 660, z: 1.22 }; // runs off the bottom edge
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const s = await serve();
  const { browser, page } = await launch({ width: 1400, height: 800, scale: 2 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await page.evaluateOnNewDocument(() => { if (window === window.top) window.__store = { local: { aiProvider: "gemini", aiApiKey: "demo", pageGuide: false }, session: {} }; });
  await page.goto("http://localhost:8765/store.html");
  const D = (fn, ...a) => page.evaluate(fn, ...a);
  const waitFor = async (f, sel, ms = 60000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(200)) if (await D((f, s) => !!document.getElementById(f).contentDocument?.querySelector(s), f, sel)) return; throw new Error("timeout " + sel); };
  const click = (f, sel) => D((f, s) => document.getElementById(f).contentDocument.querySelector(s).click(), f, sel);
  const toTop = (f, sel, text = "", gap = 12) => D((f, s, t, gap) => {
    const d = document.getElementById(f).contentDocument, el = [...d.querySelectorAll(s)].find(e => e.textContent.includes(t));
    let p = el.parentElement; while (p && !(p.scrollHeight > p.clientHeight + 5 && /auto|scroll/.test(d.defaultView.getComputedStyle(p).overflowY))) p = p.parentElement;
    p.scrollTop += el.getBoundingClientRect().top - p.getBoundingClientRect().top - gap;
  }, f, sel, text, gap);
  const save = async (name, spec) => {
    await D(o => shot(o), spec); await sleep(700);
    const tmp = path.join(OUT, `.${name}.png`);
    await page.screenshot({ path: tmp, clip: { x: 0, y: 0, width: spec.w, height: spec.h } });
    // drawn at 2x, saved at the exact size as 24-bit PNG (the store refuses alpha)
    execFileSync("python3", ["-c", "import sys;from PIL import Image;Image.open(sys.argv[1]).convert('RGB').resize((int(sys.argv[3]),int(sys.argv[4])),Image.LANCZOS).save(sys.argv[2],optimize=True)", tmp, path.join(OUT, `${name}.png`), spec.w, spec.h]);
    fs.unlinkSync(tmp); console.log(name);
  };
  const S = { w: 1280, h: 800 };

  // Tiles
  await save("promo-small-440x280", { w: 440, h: 280, html: `<div class="txt" style="inset:0;align-items:center;text-align:center;gap:14px"><img src="ext/icons/logo.png" style="height:84px"><h1 style="font-size:42px">Repolyze</h1><p style="font-size:20px;color:#d5dae0">Find GitHub issues that are<br>really free to work on</p></div>` });

  // Issues
  await D(() => { window.__demoUrl = "https://github.com/oppia/oppia"; shot({ w: 1280, h: 800, html: "", panel: { x: 690, y: 56, w: 430, h: 660, z: 1.22 } }); document.getElementById("panelf").src = "ext/panel/sidepanel.html"; });
  await waitFor("panelf", "#issues-list .row-open"); await sleep(2500);
  await save("screenshot-2-issues", { ...S, panel: PANEL, html: side("Find issues <b>newcomers can take</b>", "Good first issues, what each one needs, and how old it is. Right beside GitHub.") });
  await D(() => document.getElementById("panelf").contentDocument.querySelectorAll("#issues-list .row-open")[1].click());
  await waitFor("panelf", "#brief-body .verdict"); await sleep(1500);
  const prs = await D(() => (document.getElementById("panelf").contentDocument.querySelector("#brief-body").textContent.match(/(\d+) open PRs/) || [])[1]);
  if (!prs) throw new Error("the brief no longer says how many PRs are open");
  await save("screenshot-1-is-it-free", { ...S, panel: PANEL, html: side(`GitHub says “open”.<br><b>${prs} PRs are already<br>on it.</b>`, "Repolyze checks assignees, linked pull requests and comments, so you don’t start work someone else is finishing.") });
  await save("promo-marquee-1400x560", { w: 1400, h: 560, panel: { x: 860, y: 48, w: 430, h: 480, z: 1.12 }, html: `<div class="txt" style="left:80px;top:0;width:720px;height:560px;gap:24px">${brand}<h1 style="font-size:62px">Find GitHub issues that are <b>really free to work on</b></h1><p style="font-size:25px">See where to start, who to ask and how the code runs.</p></div>` });
  await toTop("panelf", "#brief-body .section-title", "Where to start", 104);
  await save("screenshot-3-where-to-start", { ...S, panel: PANEL, html: side("Know <b>where to start</b>", "The files an issue involves and why, who to ask, and the steps from clone to pull request.") });

  // Map
  await D(() => { window.__demoUrl = "https://github.com/psf/requests"; document.getElementById("panelf").contentWindow.handleRepoRefresh(window.__demoUrl); });
  await click("panelf", '.tab-btn[data-tab="repo"]'); await waitFor("panelf", "#repo-identity #map-open"); await sleep(2500);
  const MAP = { x: 60, y: 196, w: 1160, h: 640, z: 1 };
  await D(o => shot(o), { ...S, html: "", map: MAP });
  await click("panelf", "#map-open"); await waitFor("mapf", ".fm-ov-card");
  await D(() => { const d = document.getElementById("mapf").contentDocument; d.querySelector("#fm-q").value = "basic auth"; d.querySelector("#fm-q-go").click(); });
  await waitFor("mapf", ".fm-trace-step"); await sleep(1200);
  await save("alternate-reading-order", { ...S, map: MAP, html: `<div class="txt" style="left:60px;top:0;width:1160px;height:196px;gap:14px"><h1 style="font-size:46px">New codebase? See <b>how it runs</b></h1><p style="font-size:22px">The files to read, in order, and the functions behind a feature, matched by name without AI.</p></div>` });

  // The file map, with one file picked: what it loads and what loads it
  await click("mapf", ".fm-trace-close"); await click("mapf", "#fm-v-files");
  await waitFor("mapf", '#fm-boxes .fm-box[data-path="src/requests/sessions.py"]'); await sleep(1500);
  const MAPPED = { x: 60, y: 180, w: 1365, h: 700, z: 0.85 };
  await D(o => shot(o), { ...S, html: "", map: MAPPED }); await sleep(400);
  await click("mapf", "#fm-fit"); await sleep(400);
  await click("mapf", '#fm-boxes .fm-box[data-path="src/requests/sessions.py"]'); await sleep(900);
  await save("screenshot-4-map", { ...S, map: MAPPED, html: `<div class="txt" style="left:60px;top:0;width:1160px;height:180px;gap:14px"><h1 style="font-size:46px">See how the code <b>fits together</b></h1><p style="font-size:22px">Where it starts, what loads what, and which files matter most. Works without AI.</p></div>` });

  // Ask: the recorded real answer (www/replies.json)
  await D(o => shot(o), { ...S, html: "", panel: PANEL });
  await click("panelf", '.tab-btn[data-tab="chat"]'); await sleep(300);
  await D(() => { const d = document.getElementById("panelf").contentDocument; d.querySelector("#chat-input").value = "@adapters.py how does it work?"; d.querySelector("#send-btn").click(); });
  await waitFor("panelf", ".msg-wrap-bot .msg-sources"); await sleep(400);
  await D(() => { document.getElementById("panelf").contentDocument.getElementById("chat-history").scrollTop = 0; });
  await save("screenshot-5-ask", { ...S, panel: PANEL, html: side("Ask about the code. <b>Check every answer.</b>", "Answers link to the lines they came from. Type @ to mention a file. Works with your own free Gemini key, or Ollama on your computer.") });
  await browser.close(); s.close();
})().catch(e => { console.error(e); process.exit(1); });
