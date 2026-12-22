const { serve, launch } = require("./lib");
const REC = process.env.REC === "1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const s = await serve();
  const { browser, page } = await launch({ width: 1920, height: 1080, scale: 1 });
  await page.evaluateOnNewDocument(() => { if (window === window.top) window.__store = { local: { aiProvider: "gemini", aiApiKey: "demo", pageGuide: false }, session: {} }; });
  await page.goto("http://localhost:8765/stage.html");
  const D = (fn, ...a) => page.evaluate(fn, ...a);
  // SNAP=1: a still of each scene as it ends, to check a dry run
  let snaps = 0; const snap = () => process.env.SNAP ? page.screenshot({ path: `${process.env.SNAP}/s${String(snaps++).padStart(2, "0")}.png` }) : null;
  const waitFor = async (frame, sel, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await D((f, s) => !!document.getElementById(f).contentDocument?.querySelector(s), frame, sel)) return; await sleep(250); } throw new Error("timeout " + sel); };

  // Warm up off camera: panel loads requests, builds its map
  await D(() => { demo.card("Repolyze", "Find an issue you can actually take.<br>Know where to start.", "Free Chrome extension"); demo.go("psf/requests", "gh-requests.png"); demo.cursor(1250, 760, 0); });
  await D(() => demo.openPanel());
  await waitFor("panelf", '.tab-btn[data-tab="repo"]');
  await D(() => document.getElementById("panelf").contentDocument.querySelector('.tab-btn[data-tab="repo"]').click());
  await waitFor("panelf", "#repo-identity #map-open");
  await sleep(2500); // the map builds in the background
  await D(() => { demo.go("oppia/oppia", "gh-oppia.png"); document.getElementById("panelf").contentWindow.handleRepoRefresh("https://github.com/oppia/oppia"); });
  await D(() => document.getElementById("panelf").contentDocument.querySelector('.tab-btn[data-tab="contribute"]').click());
  await waitFor("panelf", "#issues-list .row-open");
  await D(() => document.getElementById("panel").classList.remove("on"));
  await sleep(1200);

  let rec; if (REC) rec = await require("./cast").startCast(page, __dirname + "/frames");
  const t0 = Date.now(), mark = l => { console.log(((Date.now() - t0) / 1000).toFixed(1), l); return snap(); };

  await D(() => { window.__events = window.__events.slice(0, 0); demo.sfx("card"); });
  // 1 · title
  await sleep(2800); await D(() => demo.hideCard()); await sleep(900);
  // 2 · issues newcomers can take
  await mark("issues");
  await D(() => demo.openPanel()); await sleep(900);
  await D(() => demo.caption("Find issues <b>newcomers can pick up.</b>", "left"));
  await D(() => demo.focus(1130, 72, 430, 560)); await sleep(3000);
  // 3 · one issue → is it really free?
  await mark("brief");
  await D(() => demo.click("panelf", d => d.querySelectorAll("#issues-list .row-open")[1]));
  await waitFor("panelf", "#brief-body .verdict"); await sleep(500);
  const prs = await D(() => (document.getElementById("panelf").contentDocument.querySelector("#brief-body").textContent.match(/(\d+) open PRs/) || [])[1]);
  await D(() => demo.sfx("alert"));
  if (!prs) throw new Error("the brief no longer says how many PRs are open: rewrite the caption");
  await D(n => demo.caption(`GitHub says “open”. <b>${n} PRs are already on it.</b>`, "left"), prs);
  await D(() => demo.cursor(1530, 800, 700));
  await D(() => demo.focus(1130, 190, 430, 480)); await sleep(4200);
  // 4 · where to start, who owns it
  await mark("start");
  await D(() => demo.caption("See <b>where to start</b> and <b>who to ask.</b>", "left"));
  await D(() => { const d = document.getElementById("panelf").contentDocument; const h = [...d.querySelectorAll("#brief-body .section-title")].find(e => /Where to start/.test(e.textContent)); h.scrollIntoView({ behavior: "smooth", block: "start" }); });
  await sleep(2400);
  await D(() => { const d = document.getElementById("panelf").contentDocument; const h = [...d.querySelectorAll("#brief-body .section-title")].find(e => /Contributors involved/.test(e.textContent)); h.scrollIntoView({ behavior: "smooth", block: "center" }); });
  await sleep(2600);
  // 5 · another repo: how it runs → the map
  await mark("map");
  await D(() => { demo.caption(""); demo.unfocus(); }); await sleep(500);
  await D(() => { demo.go("psf/requests", "gh-requests.png"); document.getElementById("panelf").contentWindow.handleRepoRefresh("https://github.com/psf/requests"); });
  await sleep(900);
  await D(() => demo.caption("New codebase? See <b>how it runs.</b>", "left"));
  await D(() => demo.click("panelf", '.tab-btn[data-tab="repo"]')); await waitFor("panelf", "#repo-identity #map-open");
  await D(() => demo.focusOn("panelf", "#repo-identity", 120)); await sleep(2200);
  await D(() => demo.click("panelf", "#map-open")); await sleep(300);
  await D(() => demo.unfocus()); await waitFor("mapf", ".fm-ov-card"); await sleep(500);
  await D(() => demo.caption("The files to read, <b>in order.</b>"));
  await D(() => demo.focus(40, 172, 1100, 619)); await sleep(3000);
  // 6 · how does X work?
  await mark("trace");
  await D(() => demo.caption("Ask how a feature works. <b>Get the functions.</b>"));
  await D(() => demo.focus(40, 70, 1100, 450)); await sleep(700);
  await D(() => demo.click("mapf", "#fm-q")); await D(() => demo.type("mapf", "#fm-q", "basic auth"));
  await D(() => demo.click("mapf", "#fm-q-go")); await sleep(3000);
  // 7 · Ask, naming a file with @
  await mark("ask");
  await D(() => { demo.caption(""); demo.unfocus(); demo.go("psf/requests", "gh-requests.png"); }); await sleep(500);
  await D(() => demo.click("panelf", '.tab-btn[data-tab="chat"]')); await sleep(300);
  await D(() => demo.caption("Ask about any file. <b>Just type @.</b>", "left"));
  await D(() => demo.focus(1130, 386, 430, 480)); await sleep(700);
  await D(() => demo.click("panelf", "#chat-input"));
  // Typed out exactly as in the recorded run, so the app reads the same file for the same answer
  await D(() => demo.type("panelf", "#chat-input", "@adap", 7)); await waitFor("panelf", '.file-suggest-item[data-path="src/requests/adapters.py"]'); await sleep(900);
  await D(() => demo.type("panelf", "#chat-input", "ters.py how does it work?", 16)); await sleep(400);
  await D(() => demo.click("panelf", "#send-btn"));
  await D(() => demo.focus(1130, 72, 430, 794));
  await waitFor("panelf", ".chat-msg-bot.streaming"); await sleep(900);
  await D(() => demo.caption("Answers link to <b>the exact lines.</b>", "left"));
  await waitFor("panelf", ".msg-wrap-bot .msg-sources"); await D(() => demo.sfx("done")); await sleep(500);
  await D(() => { const d = document.getElementById("panelf").contentDocument; d.querySelector(".msg-wrap-bot").scrollIntoView({ behavior: "smooth", block: "start" }); demo.focus(1130, 190, 430, 420); });
  await sleep(1500);
  await D(() => demo.moveTo("panelf", d => [...d.querySelectorAll(".chat-msg-bot a.cite")].find(a => /:\d+$/.test(a.textContent)))); await sleep(3000);
  // 8 · end card
  await mark("end");
  await D(() => { demo.caption(""); demo.card("Repolyze", "Pick the right issue. Understand the code.<br>Start contributing sooner.", "Add to Chrome — free"); });
  await sleep(3500);
  const read = await D(() => [...document.getElementById("panelf").contentDocument.querySelectorAll(".msg-wrap-bot .source-chip")].map(c => c.dataset.path).join(", ") + " · unverified links: " + document.getElementById("panelf").contentDocument.querySelectorAll(".cite-unverified, .cite-unread").length);
  await mark("done"); console.log("Ask read:", read);
  if (rec) { require("fs").writeFileSync(__dirname + "/frames/events.json", JSON.stringify({ start: rec.start(), events: await D(() => window.__events) })); console.log("frames", await rec.stop()); }
  await browser.close(); s.close();
})().catch(e => { console.error(e); process.exit(1); });
