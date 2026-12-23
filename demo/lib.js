const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { execSync } = require("child_process");
const puppeteer = require("puppeteer-core");
const D = __dirname, WWW = path.join(D, "www"), CACHE = path.join(D, "cache");
const TOKEN = execSync("gh auth token").toString().trim();
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };

function serve(port = 8765) {
  return new Promise(res => {
    const s = http.createServer((req, rsp) => {
      const p = path.join(WWW, decodeURIComponent(new URL(req.url, "http://x").pathname));
      fs.readFile(p, (e, b) => { if (e) { rsp.writeHead(404); return rsp.end(); } rsp.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" }); rsp.end(b); });
    }).listen(port, () => res(s));
  });
}

async function cached(url, method, headers) {
  const key = crypto.createHash("sha1").update(method + " " + url).digest("hex");
  const f = path.join(CACHE, key + ".json");
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
  const h = { "user-agent": "repolyze-demo", accept: headers.accept || "application/vnd.github+json" };
  if (/api\.github\.com/.test(url)) h.authorization = "Bearer " + TOKEN;
  const r = await fetch(url, { method, headers: h });
  const body = Buffer.from(await r.arrayBuffer()).toString("base64");
  const keep = {}; for (const k of ["content-type", "link", "etag"]) if (r.headers.get(k)) keep[k] = r.headers.get(k);
  keep["x-ratelimit-limit"] = "5000"; keep["x-ratelimit-remaining"] = "4900"; keep["x-ratelimit-reset"] = String(Math.floor(Date.now() / 1000) + 3600);
  keep["access-control-allow-origin"] = "*"; keep["access-control-expose-headers"] = "*";
  const out = { url, status: r.status, headers: keep, body };
  if (r.status < 500 && r.status !== 403 && r.status !== 429) fs.writeFileSync(f, JSON.stringify(out));
  return out;
}

async function launch({ width = 1280, height = 720, scale = 1.5 } = {}) {
  const browser = await puppeteer.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: "new", args: [`--window-size=${width},${height}`, "--hide-scrollbars", "--disable-web-security"],
    defaultViewport: { width, height, deviceScaleFactor: scale },
  });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(fs.readFileSync(path.join(D, "shim.js"), "utf8"));
  await page.setRequestInterception(true);
  page.on("request", async req => {
    const url = req.url();
    if (/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//.test(url)) {
      if (req.method() === "OPTIONS") return req.respond({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
      try { const c = await cached(url, req.method(), req.headers()); req.respond({ status: c.status, headers: c.headers, body: Buffer.from(c.body, "base64") }); }
      catch (e) { console.error("fetch fail", url, e.message); req.abort(); }
    } else if (/^(https:\/\/(generativelanguage|api\.openai|api\.anthropic)|http:\/\/localhost:11434)/.test(url)) req.abort();
    else req.continue();
  });
  page.on("pageerror", e => console.error("pageerror:", e.message));
  page.on("console", m => { if (m.type() === "error") console.error("console:", m.text().slice(0, 200)); });
  return { browser, page };
}
module.exports = { serve, launch };
