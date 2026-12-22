// Records via CDP screencast at full device resolution; writes frames + an ffmpeg concat list with real timings.
const fs = require("fs"), path = require("path");
async function startCast(page, dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
  const cdp = await page.createCDPSession();
  const frames = [];
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    const name = `f${String(frames.length).padStart(5, "0")}.jpg`;
    fs.writeFileSync(path.join(dir, name), Buffer.from(data, "base64"));
    frames.push({ name, t: metadata.timestamp });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  return { start: () => frames[0].t, async stop() {
    await cdp.send("Page.stopScreencast");
    const end = Date.now() / 1000;
    const lines = frames.map((f, i) => `file '${f.name}'\nduration ${((frames[i + 1]?.t ?? end) - f.t).toFixed(4)}`);
    lines.push(`file '${frames.at(-1).name}'`);
    fs.writeFileSync(path.join(dir, "list.txt"), lines.join("\n"));
    return frames.length;
  } };
}
module.exports = { startCast };
