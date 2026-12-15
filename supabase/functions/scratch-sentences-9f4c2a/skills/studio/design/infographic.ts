// Server-side infographic renderer. Studio's tool page only produced JSON and the browser drew it
// (Chart.js for charts, HTML for stat cards and steps). This file is the drawing half, written for
// this project: it takes the same JSON shape and returns an SVG string. Pure code, no library,
// no network, so it runs in the edge function and in a test.
//
// Radar is not drawn: Studio listed it, but a radar chart is the one shape that needs more than
// straight geometry to read well. It falls back to a bar chart and says so in `note`.

export const PALETTE = ["#4D6BFE", "#22C55E", "#F59E0B", "#EF4444", "#8B5CF6", "#06B6D4"];
const FONT = "Tajawal, 'Noto Sans Arabic', Cairo, 'Segoe UI', Arial, sans-serif";
const INK = "#1b1f2a";
const MUTED = "#5b6270";
const BG = "#ffffff";
const W = 1080;
const PAD = 64;

export type InfographicSpec =
  | { kind: "chart"; title: string; chart: { type: "bar" | "line" | "pie" | "doughnut" | "radar"; labels: string[]; datasets: { label: string; data: number[] }[] } }
  | { kind: "stats"; title: string; items: { value: string; label: string; note: string }[] }
  | { kind: "steps"; title: string; steps: { title: string; text: string }[] };

/** Studio's validator, ported: the model's JSON becomes a safe shape or an error. */
export function normalizeInfographic(raw: unknown): InfographicSpec {
  let data: any = raw;
  if (typeof raw === "string") {
    try { data = JSON.parse(raw); } catch { throw new Error("bad_data"); }
  }
  if (!data || typeof data !== "object") throw new Error("bad_data");
  const title = typeof data.title === "string" ? data.title.slice(0, 120) : "";
  if (data.kind === "chart" && data.chart && typeof data.chart === "object") {
    const types = ["bar", "line", "pie", "doughnut", "radar"];
    const type = types.includes(data.chart.type) ? data.chart.type : "bar";
    const labels = (Array.isArray(data.chart.labels) ? data.chart.labels : []).map((x: unknown) => String(x).slice(0, 60)).slice(0, 24);
    const datasets = (Array.isArray(data.chart.datasets) ? data.chart.datasets : [])
      .slice(0, 6)
      .map((d: any) => ({
        label: String(d?.label ?? "").slice(0, 60),
        data: (Array.isArray(d?.data) ? d.data : []).map((n: unknown) => (Number.isFinite(Number(n)) ? Number(n) : 0)).slice(0, labels.length || 24),
      }))
      .filter((d: { data: number[] }) => d.data.length);
    if (!labels.length || !datasets.length) throw new Error("bad_data");
    return { kind: "chart", title, chart: { type, labels, datasets } };
  }
  if (data.kind === "stats") {
    const items = (Array.isArray(data.items) ? data.items : [])
      .slice(0, 8)
      .map((it: any) => ({ value: String(it?.value ?? "").slice(0, 24), label: String(it?.label ?? "").slice(0, 90), note: String(it?.note ?? "").slice(0, 120) }))
      .filter((it: { value: string; label: string }) => it.value && it.label);
    if (!items.length) throw new Error("bad_data");
    return { kind: "stats", title, items };
  }
  if (data.kind === "steps") {
    const steps = (Array.isArray(data.steps) ? data.steps : [])
      .slice(0, 10)
      .map((s: any) => ({ title: String(s?.title ?? "").slice(0, 80), text: String(s?.text ?? "").slice(0, 200) }))
      .filter((s: { title: string }) => s.title);
    if (!steps.length) throw new Error("bad_data");
    return { kind: "steps", title, steps };
  }
  throw new Error("bad_data");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n: number) => new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 }).format(n);

/** Arabic has no fixed advance, so wrapping uses a conservative average width per character. */
function wrap(text: string, size: number, maxWidth: number): string[] {
  const per = size * 0.52;
  const maxChars = Math.max(4, Math.floor(maxWidth / per));
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= maxChars) cur += " " + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

/** `anchor` is the physical side the text hugs: "end" means its right edge sits at x. In an
 *  SVG text run with direction="rtl" the keywords flip (start is the right edge), so they are
 *  swapped here and callers think in screen terms. */
function text(x: number, y: number, s: string, size: number, fill: string, opts: { weight?: number; anchor?: "start" | "middle" | "end" } = {}): string {
  const physical = opts.anchor ?? "end";
  const svgAnchor = physical === "end" ? "start" : physical === "start" ? "end" : "middle";
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${opts.weight ?? 400}" fill="${fill}" text-anchor="${svgAnchor}" direction="rtl" unicode-bidi="plaintext">${esc(s)}</text>`;
}

function lines(x: number, y: number, s: string, size: number, fill: string, maxWidth: number, opts: { weight?: number; anchor?: "start" | "middle" | "end" } = {}): { svg: string; height: number } {
  const ls = wrap(s, size, maxWidth);
  const lh = Math.round(size * 1.5);
  return { svg: ls.map((l, i) => text(x, y + i * lh, l, size, fill, opts)).join(""), height: ls.length * lh };
}

function frame(title: string, body: string, height: number, note?: string): string {
  const t = title ? lines(W - PAD, 110, title, 46, INK, W - 2 * PAD, { weight: 700 }) : { svg: "", height: 0 };
  return t.svg + body + (note ? text(W - PAD, height - 28, note, 22, MUTED) : "");
}

function svgDoc(inner: string, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}">` +
    `<rect width="${W}" height="${height}" fill="${BG}"/>` +
    `<rect width="${W}" height="10" fill="${PALETTE[0]}"/>${inner}</svg>`;
}

function statsSvg(spec: Extract<InfographicSpec, { kind: "stats" }>): string {
  const top = spec.title ? 200 : 90;
  const cols = 2, gap = 28, cw = (W - 2 * PAD - gap) / cols;
  let rows = 0, y = top, rowH = 0;
  const cells: string[] = [];
  spec.items.forEach((it, i) => {
    const col = i % cols;
    if (col === 0 && i > 0) { y += rowH + gap; rowH = 0; }
    const x = W - PAD - cw * (col + 1) - gap * col;
    const lab = wrap(it.label, 28, cw - 60);
    const note = it.note ? wrap(it.note, 22, cw - 60) : [];
    const h = 40 + 96 + lab.length * 40 + (note.length ? note.length * 32 + 8 : 0) + 30;
    rowH = Math.max(rowH, h);
    const color = PALETTE[i % PALETTE.length];
    let c = `<rect x="${x}" y="${y}" width="${cw}" height="${h}" rx="26" fill="${color}14" stroke="${color}55" stroke-width="2"/>`;
    c += `<rect x="${x + cw - 24}" y="${y + 36}" width="6" height="64" rx="3" fill="${color}"/>`;
    c += text(x + cw - 34, y + 100, it.value, it.value.length > 9 ? 56 : 74, color, { weight: 800 });
    lab.forEach((l, k) => { c += text(x + cw - 34, y + 150 + k * 40, l, 28, INK, { weight: 600 }); });
    note.forEach((l, k) => { c += text(x + cw - 34, y + 150 + lab.length * 40 + 8 + k * 32, l, 22, MUTED); });
    cells.push(c);
    rows = i;
  });
  y += rowH + 60;
  return svgDoc(frame(spec.title, cells.join(""), y), y);
}

function stepsSvg(spec: Extract<InfographicSpec, { kind: "steps" }>): string {
  let y = spec.title ? 210 : 100;
  const out: string[] = [];
  const start = y;
  const tw = W - 2 * PAD - 120;
  const items: { y: number; h: number }[] = [];
  spec.steps.forEach((s, i) => {
    const color = PALETTE[i % PALETTE.length];
    const body = s.text ? wrap(s.text, 26, tw) : [];
    const h = 52 + body.length * 40;
    items.push({ y, h });
    out.push(`<circle cx="${W - PAD - 32}" cy="${y + 26}" r="32" fill="${color}"/>`);
    out.push(text(W - PAD - 32, y + 38, num(i + 1), 34, "#ffffff", { weight: 800, anchor: "middle" }));
    out.push(text(W - PAD - 100, y + 36, s.title, 34, INK, { weight: 700 }));
    body.forEach((l, k) => out.push(text(W - PAD - 100, y + 80 + k * 40, l, 26, MUTED)));
    y += h + 44;
  });
  const first = items[0], last = items[items.length - 1];
  const rail = items.length > 1 ? `<rect x="${W - PAD - 35}" y="${first.y + 52}" width="6" height="${last.y - first.y - 20}" rx="3" fill="#d9deea"/>` : "";
  return svgDoc(frame(spec.title, rail + out.join(""), y), y);
}

function chartSvg(spec: Extract<InfographicSpec, { kind: "chart" }>): string {
  const { labels, datasets } = spec.chart;
  let type = spec.chart.type;
  const note = type === "radar" ? "رُسم كمخطط أعمدة" : "";
  if (type === "radar") type = "bar";
  const top = spec.title ? 190 : 80;
  const multi = datasets.length > 1;
  const legend = (items: { label: string; color: string }[], y0: number) => {
    let x = W - PAD, y = y0, s = "";
    for (const it of items) {
      const w = Math.max(90, it.label.length * 15 + 56);
      if (x - w < PAD) { x = W - PAD; y += 40; }
      s += `<rect x="${x - 24}" y="${y - 20}" width="24" height="24" rx="6" fill="${it.color}"/>` + text(x - 36, y, it.label, 24, INK);
      x -= w;
    }
    return { svg: s, bottom: y + 30 };
  };

  if (type === "pie" || type === "doughnut") {
    const data = datasets[0].data.map((v) => Math.max(0, v));
    const total = data.reduce((a, b) => a + b, 0) || 1;
    const cx = W / 2, cy = top + 270, R = 250, r = type === "doughnut" ? 130 : 0;
    let a0 = -Math.PI / 2, s = "";
    data.forEach((v, i) => {
      const a1 = a0 + (v / total) * Math.PI * 2;
      const color = PALETTE[i % PALETTE.length];
      if (v / total > 0.9995) {
        s += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${color}"/>`;
        if (r) s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${BG}"/>`;
      } else if (v > 0) {
        const p = (a: number, rad: number) => `${(cx + rad * Math.cos(a)).toFixed(1)} ${(cy + rad * Math.sin(a)).toFixed(1)}`;
        const big = a1 - a0 > Math.PI ? 1 : 0;
        s += r
          ? `<path d="M ${p(a0, R)} A ${R} ${R} 0 ${big} 1 ${p(a1, R)} L ${p(a1, r)} A ${r} ${r} 0 ${big} 0 ${p(a0, r)} Z" fill="${color}" stroke="${BG}" stroke-width="4"/>`
          : `<path d="M ${cx} ${cy} L ${p(a0, R)} A ${R} ${R} 0 ${big} 1 ${p(a1, R)} Z" fill="${color}" stroke="${BG}" stroke-width="4"/>`;
        const mid = (a0 + a1) / 2, lr = r ? (R + r) / 2 : R * 0.64;
        if (v / total >= 0.06) s += text(cx + lr * Math.cos(mid), cy + lr * Math.sin(mid) + 10, `${num(Math.round((v / total) * 1000) / 10)}٪`, 30, "#ffffff", { weight: 800, anchor: "middle" });
      }
      a0 = a1;
    });
    const lg = legend(labels.map((l, i) => ({ label: `${l} (${num(data[i] ?? 0)})`, color: PALETTE[i % PALETTE.length] })), cy + R + 70);
    return svgDoc(frame(spec.title, s + lg.svg, lg.bottom + 50, note), lg.bottom + 50);
  }

  // bar and line share axes
  const chartH = 520, left = PAD + 70, right = W - PAD, plotW = right - left, y0 = top + chartH;
  const maxV = Math.max(1, ...datasets.flatMap((d) => d.data));
  const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(maxV))); const f = maxV / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; })();
  const yOf = (v: number) => y0 - (Math.max(0, v) / nice) * chartH;
  let s = "";
  for (let g = 0; g <= 5; g++) {
    const v = (nice / 5) * g, y = yOf(v);
    s += `<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="#e6e9f1" stroke-width="2"/>` + text(left - 12, y + 8, num(v), 22, MUTED);
  }
  // Arabic reads right to left: the first label sits on the right
  const n = labels.length, slot = plotW / n;
  const xOf = (i: number) => right - slot * (i + 0.5);
  if (type === "bar") {
    const gw = Math.min(90, (slot * 0.7) / datasets.length);
    datasets.forEach((d, di) => d.data.forEach((v, i) => {
      const cx = xOf(i) + ((datasets.length - 1) / 2 - di) * gw;
      const h = y0 - yOf(v);
      s += `<rect x="${(cx - (gw - 6) / 2).toFixed(1)}" y="${yOf(v).toFixed(1)}" width="${(gw - 6).toFixed(1)}" height="${h.toFixed(1)}" rx="8" fill="${PALETTE[di % PALETTE.length]}"/>`;
      s += text(cx, yOf(v) - 12, num(v), 22, INK, { weight: 700, anchor: "middle" });
    }));
  } else {
    datasets.forEach((d, di) => {
      const color = PALETTE[di % PALETTE.length];
      const pts = d.data.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`);
      s += `<polyline points="${pts.join(" ")}" fill="none" stroke="${color}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>`;
      d.data.forEach((v, i) => {
        s += `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(v).toFixed(1)}" r="9" fill="${BG}" stroke="${color}" stroke-width="5"/>`;
        // the second series labels itself below its point so two close values do not overprint
        s += text(xOf(i), yOf(v) + (di % 2 ? 44 : -22), num(v), 22, INK, { weight: 700, anchor: "middle" });
      });
    });
  }
  labels.forEach((l, i) => {
    const ls = wrap(l, 24, slot - 8);
    ls.slice(0, 2).forEach((t, k) => { s += text(xOf(i), y0 + 40 + k * 30, t, 24, INK, { anchor: "middle" }); });
  });
  let bottom = y0 + 130;
  if (multi) {
    const lg = legend(datasets.map((d, i) => ({ label: d.label || `سلسلة ${num(i + 1)}`, color: PALETTE[i % PALETTE.length] })), bottom);
    s += lg.svg; bottom = lg.bottom;
  }
  return svgDoc(frame(spec.title, s, bottom + 40, note), bottom + 40);
}

export function renderInfographic(spec: InfographicSpec): string {
  if (spec.kind === "stats") return statsSvg(spec);
  if (spec.kind === "steps") return stepsSvg(spec);
  return chartSvg(spec);
}
