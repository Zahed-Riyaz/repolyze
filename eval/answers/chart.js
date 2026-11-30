// ── The answer eval's results as a chart page ────────────────────────────────
// renderReport(run, { baseline, comparison }) → one self-contained HTML page:
// per question type, pass / files / functions / must-mention drawn as counts
// (a track for the total, a bar for the hits; the baseline beside this run when
// comparing), stat tiles for truncated and failed runs, the got-worse list, and
// a table view. renderHistory(baselines) → one small line chart per measure
// across every saved baseline, oldest first.
// Pages hold scores only, never answer text (holdout answers stay unread).
// No dependencies: inline SVG, CSS custom properties for light and dark.
//
//   node eval/answers/chart.js eval/answers/results/<timestamp>.json   rebuild one run's page

const fs = require("fs");
const path = require("path");
const { summarise } = require("./report");

const TYPES = ["locate", "explain-file", "cross-file", "whole-repo", "topic-switch", "unanswerable"];
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Palette: categorical slots 1–2 of the reference palette, validated for light and
// dark (blue = this run, orange = baseline); text never wears the series colour.
const STYLE = `
.viz-root { color-scheme: light; --surface-1:#ffffff; --surface-2:#f6f6f6; --text-primary:#191919; --text-secondary:#666666;
  --grid:#e4e4e4; --track:#efefef; --series-run:#257de0; --series-base:#f47230; --critical:#dc3c3d; }
@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .viz-root { color-scheme: dark; --surface-1:#191919; --surface-2:#222222;
  --text-primary:#efefef; --text-secondary:#9c9c9c; --grid:#333333; --track:#383838; --series-run:#338ced; --series-base:#e76624; } }
:root[data-theme="dark"] .viz-root { color-scheme: dark; --surface-1:#191919; --surface-2:#222222; --text-primary:#efefef; --text-secondary:#9c9c9c;
  --grid:#333333; --track:#383838; --series-run:#338ced; --series-base:#e76624; }
body { margin:0; }
.viz-root { background:var(--surface-1); color:var(--text-primary); font:14px/1.45 system-ui, -apple-system, sans-serif; padding:24px 28px 48px; min-height:100vh; box-sizing:border-box; }
h1 { font-size:20px; margin:0 0 4px; } h2 { font-size:15px; margin:28px 0 8px; }
.sub { color:var(--text-secondary); margin:0 0 18px; }
.tiles { display:flex; gap:12px; flex-wrap:wrap; margin:0 0 8px; }
.tile { background:var(--surface-2); border-radius:8px; padding:10px 14px; min-width:120px; }
.tile b { display:block; font-size:22px; } .tile span { color:var(--text-secondary); font-size:12px; }
.legend { display:flex; gap:16px; color:var(--text-secondary); font-size:12px; margin:4px 0 6px; }
.legend i { display:inline-block; width:12px; height:8px; border-radius:2px; margin-right:6px; vertical-align:middle; }
svg text { fill:var(--text-primary); font-size:12px; } svg .muted { fill:var(--text-secondary); }
.track { fill:var(--track); } .bar-run { fill:var(--series-run); } .bar-base { fill:var(--series-base); }
.gridline { stroke:var(--grid); stroke-width:1; } .line-run { stroke:var(--series-run); stroke-width:2; fill:none; }
.pt { fill:var(--series-run); stroke:var(--surface-1); stroke-width:2; }
.hit { fill:transparent; } .hit:hover + .bar-run, .hit:hover + .bar-base { opacity:.8; }
table { border-collapse:collapse; font-size:12px; margin-top:6px; } th, td { padding:4px 10px; text-align:left; border-bottom:1px solid var(--grid); }
th { color:var(--text-secondary); font-weight:600; } td.n { text-align:right; font-variant-numeric:tabular-nums; }
details summary { cursor:pointer; color:var(--text-secondary); margin-top:10px; }
.regression { color:var(--critical); font-weight:600; } .note { color:var(--text-secondary); }
ul.list { margin:4px 0; padding-left:18px; } code { font-size:12px; }
#tip { position:fixed; pointer-events:none; background:var(--surface-2); color:var(--text-primary); border:1px solid var(--grid);
  border-radius:6px; padding:6px 8px; font-size:12px; display:none; box-shadow:0 2px 8px rgba(0,0,0,.15); }
`;
// Hover: any element with data-tip shows it
const TIP_SCRIPT = `<div id="tip"></div><script>
(() => { const tip = document.getElementById("tip");
  document.addEventListener("mousemove", (e) => { const t = e.target.closest && e.target.closest("[data-tip]");
    if (!t) { tip.style.display = "none"; return; }
    tip.textContent = t.getAttribute("data-tip"); tip.style.display = "block";
    tip.style.left = (e.clientX + 12) + "px"; tip.style.top = (e.clientY + 12) + "px"; }); })();
</script>`;

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${STYLE}</style></head>
<body><div class="viz-root">${body}</div>${TIP_SCRIPT}</body></html>
`;

// The four measures, as {hit, total} for one type's summary row
const MEASURES = [
  { key: "pass", label: "Pass", of: (t, type) => (type === "unanswerable" ? { hit: t.abstains, total: t.n, label: "Abstained" } : { hit: t.pass, total: t.n }) },
  { key: "files", label: "Files", of: (t) => ({ hit: t.fileHit, total: t.fileTotal }) },
  { key: "functions", label: "Functions", of: (t) => ({ hit: t.symHit, total: t.symTotal }) },
  { key: "mention", label: "Must-mention", of: (t) => ({ hit: t.mentionHit, total: t.mentionTotal }) },
];

function setupLine(run) {
  const s = run.setup || {};
  return `${esc(s.model)} (${esc(String(s.digest || "").slice(0, 12))}) · Ollama ${esc(s.ollamaVersion)} · temperature ${esc(s.temperature)} · seeds ${esc((s.seeds || []).join(","))}`;
}

// Grid of bars: a row per type, a column per measure; counts on a shared scale per column
function typeGrid(sumRun, sumBase) {
  const types = TYPES.filter(t => sumRun.byType[t] || sumBase?.byType[t]);
  const LABEL_W = 118, COL_W = 216, BAR_W = 116, BAR_H = sumBase ? 9 : 12, GAP = 3;
  const ROW_H = sumBase ? 2 * BAR_H + GAP + 16 : BAR_H + 18;
  const HEAD = 24, W = LABEL_W + MEASURES.length * COL_W, H = HEAD + types.length * ROW_H + 4;
  const maxTotal = MEASURES.map(m => Math.max(1, ...types.flatMap(t => [sumRun, sumBase].filter(Boolean).map(s => (s.byType[t] ? m.of(s.byType[t], t).total : 0)))));
  const out = [`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Counts per question type">`];
  MEASURES.forEach((m, c) => out.push(`<text x="${LABEL_W + c * COL_W}" y="14" class="muted">${esc(m.label)}</text>`));
  types.forEach((type, r) => {
    const y0 = HEAD + r * ROW_H;
    out.push(`<line class="gridline" x1="0" x2="${W}" y1="${y0 - 4}" y2="${y0 - 4}"/>`);
    out.push(`<text x="0" y="${y0 + (sumBase ? BAR_H + 4 : BAR_H)}">${esc(type)}</text>`);
    MEASURES.forEach((m, c) => {
      const x = LABEL_W + c * COL_W;
      const series = sumBase ? [["base", sumBase], ["run", sumRun]] : [["run", sumRun]];
      series.forEach(([cls, s], k) => {
        const row = s.byType[type];
        if (!row) return;
        const v = m.of(row, type);
        const y = y0 + k * (BAR_H + GAP);
        if (!v.total) { out.push(`<text x="${x}" y="${y + BAR_H - 1}" class="muted">–</text>`); return; } // nothing to count
        const trackW = Math.round((v.total / maxTotal[c]) * BAR_W), barW = Math.round((v.hit / maxTotal[c]) * BAR_W);
        const name = cls === "run" ? "this run" : "baseline";
        const tip = `${type} · ${v.label || m.label} · ${name}: ${v.hit} of ${v.total}`;
        out.push(`<rect class="track" x="${x}" y="${y}" width="${Math.max(trackW, 2)}" height="${BAR_H}" rx="4"/>`);
        out.push(`<rect class="hit" x="${x}" y="${y - 2}" width="${BAR_W + 40}" height="${BAR_H + 4}" data-tip="${esc(tip)}"/>`);
        if (barW) out.push(`<rect class="bar-${cls}" x="${x}" y="${y}" width="${barW}" height="${BAR_H}" rx="4" pointer-events="none"/>`);
        out.push(`<text x="${x + BAR_W + 6}" y="${y + BAR_H - 1}" class="${cls === "base" ? "muted" : ""}">${v.hit}/${v.total}${v.label ? ` ${v.label.toLowerCase()}` : ""}</text>`);
      });
    });
  });
  out.push(`</svg>`);
  return out.join("");
}

function typeTable(sumRun, sumBase) {
  const types = TYPES.filter(t => sumRun.byType[t] || sumBase?.byType[t]);
  const cell = (s, t, m) => { const row = s?.byType[t]; if (!row) return "–"; const v = m.of(row, t); return `${v.hit}/${v.total}`; };
  const head = `<tr><th>Type</th>${MEASURES.map(m => `<th>${esc(m.label)}${sumBase ? " (baseline → this run)" : ""}</th>`).join("")}<th>Unknown names</th><th>Wrong-file claims</th><th>Grounded</th><th>Context chars</th></tr>`;
  const rows = types.map(t => {
    const r = sumRun.byType[t] || {};
    return `<tr><td>${esc(t)}</td>${MEASURES.map(m => `<td class="n">${sumBase ? `${cell(sumBase, t, m)} → ` : ""}${cell(sumRun, t, m)}</td>`).join("")}<td class="n">${r.unknown ?? "–"}</td><td class="n">${r.wrongFile ?? "–"}</td><td class="n">${r.groundedIn ?? 0}/${r.groundedTotal ?? 0}</td><td class="n">${r.contextChars ?? "–"}</td></tr>`;
  });
  return `<details><summary>Table view</summary><table>${head}${rows.join("")}</table></details>`;
}

function renderReport(run, { baseline = null, comparison = null } = {}) {
  const sum = summarise(run.results);
  const sumBase = baseline && comparison && !comparison.refused ? summarise(baseline.results) : null;
  const n = run.results.length;
  const truncated = Object.values(sum.truncated).reduce((a, b) => a + b, 0);
  const title = `Answer eval — ${run.args?.only ? `only ${run.args.only}` : run.args?.set || ""} · ${String(run.date || "").slice(0, 16).replace("T", " ")}`;
  const body = [`<h1>${esc(title)}</h1><p class="sub">${setupLine(run)}</p>`];
  body.push(`<div class="tiles"><div class="tile"><b>${n}</b><span>runs (questions × seeds)</span></div>`
    + `<div class="tile"><b>${truncated}</b><span>truncated? (left out of scores)</span></div>`
    + `<div class="tile"><b>${sum.errors.length}</b><span>failed (no answer)</span></div></div>`);
  body.push(`<h2>Per question type</h2><p class="note">Counts, not percentages: the gray track is the total, the bar is how many were hit.${run.results.some(r => r.type === "unanswerable") ? " Unanswerable questions count abstentions, not passes." : ""}</p>`);
  if (sumBase) body.push(`<div class="legend"><span><i style="background:var(--series-base)"></i>baseline</span><span><i style="background:var(--series-run)"></i>this run</span></div>`);
  body.push(typeGrid(sum, sumBase), typeTable(sum, sumBase));

  if (comparison) {
    body.push(`<h2>Against the baseline</h2>`);
    if (comparison.refused) body.push(`<p class="regression">Comparison refused: ${esc(comparison.refused)}</p>`);
    else {
      const trunc = Object.entries(comparison.truncatedDelta).filter(([, d]) => d);
      for (const [set, d] of trunc) body.push(`<p class="${d > 0 ? "regression" : ""}">Truncated in ${esc(set)}: ${d > 0 ? "+" : ""}${d}${d > 0 ? " ▲ regression" : ""}</p>`);
      const list = (items) => items.length ? `<ul class="list">${items.map(w => `<li><code>${esc(w.id)}</code> [seed ${esc(w.seed)}]: ${esc(w.components.join(", "))}</li>`).join("")}</ul>` : `<p class="note">None.</p>`;
      body.push(`<h2>Got worse (${comparison.gotWorse.length})</h2>${list(comparison.gotWorse)}`);
      body.push(`<h2>Got better (${comparison.gotBetter.length})</h2>${list(comparison.gotBetter)}`);
    }
  }
  if (truncated || sum.errors.length) {
    const ids = run.results.filter(r => r.truncation?.truncated).map(r => r.id);
    body.push(`<h2>Left out</h2><p class="note">${ids.length ? `Truncated: ${ids.map(i => `<code>${esc(i)}</code>`).join(", ")}. ` : ""}${sum.errors.length ? `Failed: ${sum.errors.map(i => `<code>${esc(i)}</code>`).join(", ")}.` : ""}</p>`);
  }
  return page(title, body.join("\n"));
}

// ── History across saved baselines ───────────────────────────────────────────
function totals(results) {
  const sum = summarise(results);
  const t = { pass: [0, 0], files: [0, 0], functions: [0, 0], mention: [0, 0] };
  for (const [type, row] of Object.entries(sum.byType)) {
    if (type !== "unanswerable") { t.pass[0] += row.pass; t.pass[1] += row.n; }
    t.files[0] += row.fileHit; t.files[1] += row.fileTotal;
    t.functions[0] += row.symHit; t.functions[1] += row.symTotal;
    t.mention[0] += row.mentionHit; t.mention[1] += row.mentionTotal;
  }
  return t;
}

function smallLine(points, label, max) {
  const W = 300, H = 150, L = 34, R = 44, T = 26, B = 34;
  const x = (i) => (points.length === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (points.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / Math.max(1, max));
  const out = [`<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)} across baselines">`];
  out.push(`<text x="0" y="14">${esc(label)}</text>`);
  for (const v of [0, max]) out.push(`<line class="gridline" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="muted">${v}</text>`);
  if (points.length > 1) out.push(`<polyline class="line-run" points="${points.map((p, i) => `${x(i)},${y(p.hit)}`).join(" ")}"/>`);
  points.forEach((p, i) => {
    out.push(`<circle class="pt" cx="${x(i)}" cy="${y(p.hit)}" r="5" data-tip="${esc(`${p.name}: ${p.hit} of ${p.total}`)}"/>`);
    out.push(`<text x="${x(i)}" y="${H - 18}" text-anchor="middle" class="muted">${esc(p.name)}</text>`);
  });
  const last = points[points.length - 1];
  if (last) out.push(`<text x="${x(points.length - 1)}" y="${y(last.hit) - 10}" text-anchor="middle">${last.hit}/${last.total}</text>`);
  out.push(`</svg>`);
  return out.join("");
}

// baselines: [{ name, date, setup, results }]
function renderHistory(baselines) {
  const list = [...baselines].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const rows = list.map(b => ({ name: b.name, date: b.date, setup: b.setup, t: totals(b.results) }));
  const measures = [["pass", "Pass (unanswerable left out)"], ["files", "Files"], ["functions", "Functions"], ["mention", "Must-mention"]];
  const body = [`<h1>Answer eval — saved baselines</h1><p class="sub">${list.length} baseline(s), oldest first. Each chart counts hits on its own scale (0 to the most questions in any baseline).</p>`];
  body.push(`<div class="tiles" style="gap:20px">${measures.map(([k, label]) => smallLine(rows.map(r => ({ name: r.name, hit: r.t[k][0], total: r.t[k][1] })), label, Math.max(1, ...rows.map(r => r.t[k][1])))).join("")}</div>`);
  body.push(`<details open><summary>Table view</summary><table><tr><th>Baseline</th><th>Saved</th><th>Model</th>${measures.map(([, l]) => `<th>${esc(l)}</th>`).join("")}</tr>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${esc(String(r.date).slice(0, 10))}</td><td>${esc(r.setup?.model)} · T ${esc(r.setup?.temperature)}</td>${measures.map(([k]) => `<td class="n">${r.t[k][0]}/${r.t[k][1]}</td>`).join("")}</tr>`).join("")}</table></details>`);
  return page("Answer eval — saved baselines", body.join("\n"));
}

// Every baseline in a folder, named by file
function loadBaselines(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith(".json")).map(f => ({ name: f.replace(/\.json$/, ""), ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }));
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error("usage: node eval/answers/chart.js <results.json>"); process.exit(1); }
  const out = file.replace(/\.json$/, ".html");
  fs.writeFileSync(out, renderReport(JSON.parse(fs.readFileSync(file, "utf8"))));
  console.log(`Wrote ${out}`);
}

module.exports = { renderReport, renderHistory, loadBaselines };
