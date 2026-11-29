const puppeteer = require("puppeteer-core");
(async () => {
  const b = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new", defaultViewport: { width: 1090, height: 800, deviceScaleFactor: 2 } });
  const p = await b.newPage();
  await p.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  for (const r of ["psf/requests", "oppia/oppia"]) {
    await p.goto("https://github.com/" + r, { waitUntil: "networkidle2" });
    await p.evaluate(() => document.querySelectorAll("[class*=cookie], #cookie-consent-banner").forEach(e => e.remove()));
    await p.screenshot({ path: `${__dirname}/www/gh-${r.split("/")[1]}.png` });
  }
  await b.close();
})();
