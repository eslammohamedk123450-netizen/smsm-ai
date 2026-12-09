// SVG logo handling. Studio asked the model for SVG and the browser sanitised and previewed it
// (svg-kit.js). The model call stays in the skill; this file is the part a server must own:
// pull the SVG out of the answer and strip everything that can run code or fetch something.
// The output is text only. It is an allow-list, not a block-list: an element or attribute that is
// not named here is dropped, so a new browser feature cannot become a hole.

const ELEMENTS = new Set([
  "svg", "g", "defs", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan",
  "lineargradient", "radialgradient", "stop", "clippath", "mask", "title", "desc", "use", "symbol",
]);
const ATTRS = new Set([
  "xmlns", "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points",
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-opacity", "fill-opacity",
  "opacity", "fill-rule", "clip-rule", "transform", "id", "offset", "stop-color", "stop-opacity", "gradientunits",
  "gradienttransform", "fx", "fy", "clip-path", "mask", "href", "xlink:href", "font-family", "font-size", "font-weight",
  "text-anchor", "dominant-baseline", "letter-spacing", "direction", "dx", "dy", "preserveaspectratio", "xmlns:xlink",
  "style", "class", "spreadmethod", "patternunits",
]);

export function extractSvg(reply: string): string {
  const fenced = reply.match(/```(?:svg|xml)?\s*\n?([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : reply;
  const i = body.search(/<svg[\s>]/i);
  if (i < 0) return "";
  const end = body.toLowerCase().lastIndexOf("</svg>");
  return end > i ? body.slice(i, end + 6) : "";
}

function cleanValue(name: string, value: string): string | null {
  const v = value.trim();
  if (name === "href" || name === "xlink:href") return /^#[\w-]+$/.test(v) ? v : null; // local references only
  if (name === "style") {
    // inline style may set paint and type, never load anything
    if (/url\s*\(\s*(?!#)|@import|expression|javascript:|data:/i.test(v)) return null;
    return v;
  }
  if (/javascript:|data:|<|&#|url\s*\(\s*(?!#)/i.test(v)) return null;
  return v;
}

// Dropped with everything inside them: anything that can run code, load a resource or animate.
const DROP_WITH_CHILDREN = new Set([
  "script", "foreignobject", "iframe", "object", "embed", "image", "style", "animate", "animatetransform",
  "animatemotion", "set", "video", "audio", "canvas", "link", "meta", "filter", "pattern", "marker",
]);

export function sanitizeSvg(raw: string): string {
  const src = extractSvg(raw) || raw;
  const tokens = src.match(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![\s\S]*?>|<\/?[A-Za-z][^>]*>|[^<]+/g) ?? [];
  const out: string[] = [];
  // each open element is kept, unwrapped (tag removed, children kept) or dropped with its children
  const stack: { name: string; mode: "keep" | "unwrap" | "drop"; tag: string }[] = [];
  let dropping = 0, seenRoot = false;
  for (const tok of tokens) {
    if (tok.startsWith("<!--") || tok.startsWith("<?") || tok.startsWith("<!")) continue;
    if (!tok.startsWith("<")) {
      if (!dropping && seenRoot) out.push(tok.replace(/&(?!(amp|lt|gt|quot|apos|#\d+);)/g, "&amp;"));
      continue;
    }
    const closing = tok.startsWith("</");
    const m = tok.match(/^<\/?([A-Za-z][\w:-]*)/);
    const tag = m?.[1] ?? "";
    const name = tag.toLowerCase();
    if (closing) {
      const top = stack[stack.length - 1];
      if (!top || top.name !== name) continue;
      stack.pop();
      if (top.mode === "drop") dropping--;
      else if (top.mode === "keep") out.push(`</${top.tag}>`);
      continue;
    }
    const selfClose = /\/\s*>$/.test(tok);
    let mode: "keep" | "unwrap" | "drop";
    if (dropping || DROP_WITH_CHILDREN.has(name) || (!seenRoot && name !== "svg")) mode = "drop";
    else if (ELEMENTS.has(name)) mode = "keep";
    else mode = "unwrap";
    if (mode === "drop") {
      if (!selfClose) { stack.push({ name, mode, tag }); dropping++; }
      continue;
    }
    if (mode === "unwrap") {
      if (!selfClose) stack.push({ name, mode, tag });
      continue;
    }
    if (name === "svg") seenRoot = true;
    const attrs: string[] = [];
    for (const a of tok.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      const an = a[1].toLowerCase();
      if (an.startsWith("on") || !ATTRS.has(an)) continue;
      const val = cleanValue(an, a[3] ?? a[4] ?? "");
      if (val === null) continue;
      attrs.push(`${a[1]}="${val.replace(/"/g, "&quot;")}"`);
    }
    // a <use> with no local target draws nothing and only invites trouble
    if (name === "use" && !attrs.some((x) => /^(xlink:)?href=/i.test(x))) {
      if (!selfClose) { stack.push({ name, mode: "drop", tag }); dropping++; }
      continue;
    }
    if (name === "svg" && !attrs.some((x) => x.startsWith("xmlns="))) attrs.unshift('xmlns="http://www.w3.org/2000/svg"');
    out.push(`<${tag}${attrs.length ? " " + attrs.join(" ") : ""}${selfClose ? "/" : ""}>`);
    if (!selfClose) stack.push({ name, mode, tag });
  }
  while (stack.length) {
    const top = stack.pop()!;
    if (top.mode === "keep") out.push(`</${top.tag}>`);
  }
  const svg = out.join("").trim();
  if (!/^<svg[\s>]/.test(svg)) return "";
  return /^<svg[^>]*viewBox/i.test(svg) ? svg : svg.replace(/^<svg/, '<svg viewBox="0 0 512 512"');
}
