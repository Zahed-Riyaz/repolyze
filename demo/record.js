const { serve, launch } = require("./lib");
const REC = process.env.REC === "1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const s = await serve();
  const { browser, page } = await launch({ width: 1920, height: 1080, scale: 1 });
  await page.evaluateOnNewDocument(() => { if (window === window.top) window.__store = { local: { aiProvider: "ollama", pageGuide: false }, session: {} }; });
  await page.goto("http://localhost:8765/stage.html");
  const D = (fn, ...a) => page.evaluate(fn, ...a);
  const waitFor = async (frame, sel, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await D((f, s) => !!document.getElementById(f).contentDocument?.querySelector(s), frame, sel)) return; await sleep(250); } throw new Error("timeout " + sel); };

  // Warm up off camera: panel loads requests, builds its map
  await D(() => { demo.card("Repolyze", "Understand any GitHub repo.<br>Find an issue you can actually take.", "Free Chrome extension"); demo.go("psf/requests", "gh-requests.png"); demo.cursor(1250, 760, 0); });
  await D(() => demo.openPanel());
  await waitFor("panelf", '.tab-btn[data-tab="repo"]');
  await D(() => document.getElementById("panelf").contentDocument.querySelector('.tab-btn[data-tab="repo"]').click());
  await waitFor("panelf", "#repo-map .map-chain");
  await D(() => { const d = document.getElementById("panelf").contentDocument; d.querySelector('.tab-btn[data-tab="contribute"]').click(); document.getElementById("panel").classList.remove("on"); });
  await sleep(1200);

  let rec; if (REC) rec = await require("./cast").startCast(page, __dirname + "/frames");
  const t0 = Date.now(), mark = l => console.log(((Date.now() - t0) / 1000).toFixed(1), l);

  // 1 · title
  await sleep(3000); await D(() => demo.hideCard()); await sleep(900);
  // 2 · open the panel on a repo, Repo tab → how it runs
  mark("panel");
  await D(() => demo.openPanel()); await sleep(900);
  await D(() => demo.caption("Open any repo. See <b>how it runs.</b>"));
  await D(() => demo.click("panelf", '.tab-btn[data-tab="repo"]')); await sleep(500);
  await D(() => demo.focusOn("panelf", "#repo-map", 120)); await sleep(2600);
  // 3 · open the map
  mark("map");
  await D(() => demo.click("panelf", "#repo-map .btn-primary, #repo-map button")); await sleep(300);
  await D(() => demo.unfocus()); await waitFor("mapf", ".fm-ov-card"); await sleep(600);
  await D(() => demo.caption("The files to read, <b>in order.</b>"));
  await D(() => demo.focus(40, 80, 1100, 619)); await sleep(1500);
  await D(() => demo.scroll("mapf", null, 320, 1600)); await sleep(2200);
  // 4 · how does X work?
  mark("ask");
  await D(() => demo.scroll("mapf", null, -400)); 
  await D(() => demo.caption("Ask how a feature works. <b>Get the functions.</b>"));
  await D(() => demo.focus(40, 70, 1100, 450)); await sleep(1000);
  await D(() => demo.click("mapf", "#fm-q")); await D(() => demo.type("mapf", "#fm-q", "basic auth")); await sleep(300);
  await D(() => demo.click("mapf", "#fm-q-go")); await sleep(3400);
  // 5 · another repo → contribute tab
  mark("oppia");
  await D(() => { demo.caption(""); demo.unfocus(); }); await sleep(600);
  await D(() => { demo.go("oppia/oppia", "gh-oppia.png"); document.getElementById("panelf").contentWindow.handleRepoRefresh("https://github.com/oppia/oppia"); });
  await sleep(1200);
  await D(() => demo.caption("Find issues <b>newcomers can pick up.</b>"));
  await D(() => demo.click("panelf", '.tab-btn[data-tab="contribute"]'));
  await waitFor("panelf", "#issues-list .row-open"); await sleep(400);
  await D(() => demo.focus(1130, 72, 430, 560)); await sleep(2800);
  // 6 · open a good first issue → the verdict
  mark("brief");
  await D(() => demo.click("panelf", d => d.querySelectorAll("#issues-list .row-open")[1])); 
  await waitFor("panelf", "#brief-body .verdict"); await sleep(500);
  await D(() => demo.caption("GitHub says “open”. <b>9 PRs are already on it.</b>"));
  await D(() => demo.cursor(1500, 860, 700));
  await D(() => { const r = (() => { const d = document.getElementById("panelf").contentDocument; const a = d.querySelector("#brief-body .brief-ticket, #brief-body > *").getBoundingClientRect(), b = d.querySelector("#brief-body .verdict").getBoundingClientRect(); return { y: a.y, h: b.bottom - a.y }; })(); const f = document.getElementById("panelf").getBoundingClientRect(); demo.focus(1130, 72 + r.y - 20, 430, r.h + 130); });
  await sleep(4200);
  // 7 · end card
  mark("end");
  await D(() => { demo.caption(""); demo.card("Repolyze", "Understand the code. Pick the right issue.<br>Start contributing sooner.", "Add to Chrome — free"); });
  await sleep(3500);
  mark("done");
  if (rec) console.log("frames", await rec.stop());
  await browser.close(); s.close();
})().catch(e => { console.error(e); process.exit(1); });
