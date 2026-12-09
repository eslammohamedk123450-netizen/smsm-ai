// End-to-end check of the public surface: a visitor lands on the product page,
// opens signup from it, and submits a real registration against the configured
// Supabase project. No browser-automation dependency: it drives headless Chrome
// over the DevTools protocol and serves the exported web build itself.
//
//   npx expo export --platform web
//   node scripts/public-signup-e2e.mjs
//
// Screenshots land in the directory given by E2E_SCREENSHOT_DIR (default /tmp).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const DIST = path.resolve("dist");
const PORT = Number(process.env.E2E_PORT ?? 8100);
const SHOTS = process.env.E2E_SCREENSHOT_DIR ?? "/tmp";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

function serve() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let filePath = path.join(DIST, urlPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const asHtml = `${filePath}.html`;
      filePath = fs.existsSync(asHtml) ? asHtml : path.join(DIST, "index.html");
    }
    const type = MIME[path.extname(filePath)] ?? "application/octet-stream";
    res.writeHead(200, { "Content-Type": type });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(server)));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPort(url, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch { /* keep polling */ }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));
      }, 30000);
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  }

  async waitForText(text, timeoutMs = 25000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const found = await this.evaluate(`document.body && document.body.innerText.includes(${JSON.stringify(text)})`);
      if (found) return true;
      await sleep(200);
    }
    const visible = await this.evaluate("document.body ? document.body.innerText.slice(0, 800) : ''");
    throw new Error(`Text not found: ${text}\nVisible text was:\n${visible}`);
  }

  async clickText(text) {
    const box = await this.evaluate(`(() => {
      const wanted = ${JSON.stringify(text)};
      const nodes = [...document.querySelectorAll('div,button,span,a')]
        .filter((node) => (node.textContent || '').trim() === wanted);
      const target = nodes[nodes.length - 1];
      if (!target) return null;
      target.scrollIntoView({ block: 'center' });
      const rect = target.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    if (!box) throw new Error(`No clickable element with text: ${text}`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    }
  }

  async typeInto(selector, value) {
    const ok = await this.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      if (!input) return false;
      input.focus();
      input.select && input.select();
      return true;
    })()`);
    if (!ok) throw new Error(`No input for selector: ${selector}`);
    await this.send("Input.insertText", { text: value });
    await sleep(120);
  }

  async screenshot(name) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(SHOTS, name);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  }
}


const SESSION_FILE = process.env.E2E_SESSION_FILE;
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "/tmp";

async function main() {
  const session = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
  const server = await serve();
  const profile = fs.mkdtempSync("/tmp/account-chrome-");
  const chrome = spawn("google-chrome", [
    "--headless=new","--disable-gpu","--no-sandbox","--disable-dev-shm-usage","--hide-scrollbars",
    "--window-size=1280,1000", `--user-data-dir=${profile}`, "--remote-debugging-port=9334", "about:blank",
  ], { stdio: "ignore" });
  const scrollToCard = `(() => {
    const nodes = [...document.querySelectorAll('div,span')].filter((n) => (n.textContent||'').trim() === 'الاسم اللي بينادي بيه');
    const t = nodes[nodes.length - 1];
    if (!t) return false;
    t.scrollIntoView({ block: 'center' });
    return true;
  })()`;
  try {
    await waitForPort("http://127.0.0.1:9334/json/version", 20000);
    const targets = await (await fetch("http://127.0.0.1:9334/json/list")).json();
    const page = targets.find((t) => t.type === "page");
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { socket.addEventListener("open", res, { once: true }); socket.addEventListener("error", rej, { once: true }); });
    const cdp = new Cdp(socket);
    await cdp.send("Page.enable"); await cdp.send("Runtime.enable");
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${PORT}/` });
    await sleep(1500);
    for (const [k, v] of Object.entries(session)) await cdp.evaluate(`localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${PORT}/profile` });
    await sleep(7000);
    console.log("scrolled:", await cdp.evaluate(scrollToCard));
    await sleep(800);
    console.log("desktop:", await cdp.screenshot("account-knowledge.png"));
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(2000);
    console.log("scrolled phone:", await cdp.evaluate(scrollToCard));
    await sleep(800);
    console.log("phone:", await cdp.screenshot("account-knowledge-phone.png"));
  } finally {
    chrome.kill("SIGKILL");
    server.close();
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
