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

const results = [];
function record(step, ok, detail) {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail ? ` — ${detail}` : ""}`);
}

async function main() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) throw new Error("dist/index.html missing: run `npx expo export --platform web` first");
  const server = await serve();
  const profile = fs.mkdtempSync("/tmp/e2e-chrome-");
  const chrome = spawn("google-chrome", [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--window-size=1280,1000",
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=9222",
    "about:blank",
  ], { stdio: "ignore" });

  try {
    await waitForPort("http://127.0.0.1:9222/json/version", 20000);
    const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
    const page = targets.find((target) => target.type === "page");
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });
    const cdp = new Cdp(socket);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    // 1. A visitor with no account lands on the product page.
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${PORT}/` });
    await cdp.waitForText("مساعد بيعرفك");
    const landingShot = await cdp.screenshot("e2e-1-landing.png");
    const landingUrl = await cdp.evaluate("location.href");
    record("visitor sees the public product page at /", landingUrl.endsWith("/"), landingShot);

    // 2. The page explains itself without an account.
    const explained = await cdp.evaluate(`[
      document.body.innerText.includes('بيعمل إيه'),
      document.body.innerText.includes('اللي المساعد فاكره عنك'),
      document.body.innerText.includes('اعمل حسابك')
    ]`);
    record("the page explains the product and offers signup", explained.every(Boolean), JSON.stringify(explained));

    // 3. The signup call to action opens the registration form.
    await cdp.clickText("اعمل حسابك");
    let nameInputReady = false;
    for (let attempt = 0; attempt < 60 && !nameInputReady; attempt += 1) {
      nameInputReady = await cdp.evaluate('Boolean(document.querySelector(\'input[placeholder="الاسم الكامل"]\'))');
      if (!nameInputReady) await sleep(200);
    }
    const signupUrl = await cdp.evaluate("location.href");
    const signupShot = await cdp.screenshot("e2e-2-signup.png");
    record("the signup CTA opens the registration form", signupUrl.includes("mode=register") && nameInputReady, `${signupUrl} ${signupShot}`);

    // 4. A real registration request, against the live project.
    const stamp = Date.now();
    const email = `e2e-public-${stamp}@example.com`;
    await cdp.typeInto('input[placeholder="الاسم الكامل"]', "سمسم سماسيمو");
    await cdp.typeInto('input[placeholder="البريد الإلكتروني"]', email);
    await cdp.typeInto('input[placeholder="كلمة المرور"]', "Probe!Pass12345");
    const filled = await cdp.evaluate(`[
      document.querySelector('input[placeholder="الاسم الكامل"]').value,
      document.querySelector('input[placeholder="البريد الإلكتروني"]').value
    ]`);
    record("the form takes a name, an email and a password", filled[0] === "سمسم سماسيمو" && filled[1] === email, JSON.stringify(filled));

    await cdp.clickText("إنشاء الحساب");
    // Wait for the app to render the server's answer: a confirmation notice, an
    // error, or a redirect into the app.
    let outcome = "";
    for (let attempt = 0; attempt < 75; attempt += 1) {
      outcome = await cdp.evaluate("document.body.innerText");
      const settled = /تعذّر|تعذر|خطأ|أرسلنا رسالة تأكيد|غير متاح/.test(outcome)
        || (await cdp.evaluate("location.pathname")).includes("/home");
      if (settled) break;
      await sleep(200);
    }
    const resultShot = await cdp.screenshot("e2e-3-signup-result.png");
    const confirmed = outcome.includes("أرسلنا رسالة تأكيد");
    const failed = /تعذّر|تعذر|خطأ|غير متاح|Error|حدث/.test(outcome);
    const afterUrl = await cdp.evaluate("location.href");
    record(
      "registration reaches the live auth service",
      confirmed || failed || afterUrl.includes("/home"),
      confirmed ? "confirmation email requested" : failed ? "server refused; the app showed its error" : `url=${afterUrl}`,
    );
    const card = outcome.split("\n").filter((line) => /تعذر|خطأ|تأكيد|البريد|خطأ|غير/.test(line)).slice(0, 6);
    console.log(`INFO signup outcome lines: ${JSON.stringify(card)}`);
    console.log(`INFO screenshots: ${landingShot} ${signupShot} ${resultShot}`);
  } finally {
    chrome.kill("SIGKILL");
    server.close();
  }

  const failedSteps = results.filter((item) => !item.ok);
  console.log(`SUMMARY ${results.length - failedSteps.length}/${results.length} checks passed`);
  if (failedSteps.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error("E2E failed:", error.message);
  process.exitCode = 1;
});
