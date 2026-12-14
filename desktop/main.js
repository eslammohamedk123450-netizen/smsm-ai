// Solina for the desktop: one window that holds the chat and the connection to this machine.
//
// Three pieces, and the file is organised around them:
//   * the window   — a local shell page (status, pairing code) with the site in a view below it
//   * the bridge   — bridge/solina-bridge.mjs, run by this app's own Node, so no install and no terminal
//   * the pairing  — the code the bridge prints, and one button that confirms it with the session
//                    already signed in inside this window
//
// What this file deliberately does not do: store a token, keep a key, or invent a second protocol.
// The session lives where the site puts it (Chromium's cookie/localStorage store for this app's
// profile), and the pairing goes through the same relay the browser page calls.

const { app, BrowserWindow, WebContentsView, ipcMain, clipboard, shell } = require("electron");
const { spawn } = require("node:child_process");
const { readFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const RELAY = "https://razvryvazmqvvqkzetuo.supabase.co/functions/v1/device-relay";
const SITE = "https://solina.suly.cloud/";
const HEADER_HEIGHT = 132;
const STATE_FILE = path.join(os.homedir(), ".solina", "bridge.json");

let win = null;
let view = null;
let bridge = null;
let bridgeOut = "";
let status = { state: "starting", code: "", pairUrl: "", device: "", note: "" };
let quitting = false;

const bridgePath = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "bridge", "solina-bridge.mjs")
    : path.join(__dirname, "bridge", "solina-bridge.mjs");

function publish(patch) {
  status = { ...status, ...patch };
  if (win && !win.isDestroyed()) win.webContents.send("status", status);
}

function layout() {
  if (!win || !view) return;
  const { width, height } = win.getContentBounds();
  view.setBounds({ x: 0, y: HEADER_HEIGHT, width, height: Math.max(0, height - HEADER_HEIGHT) });
}

/** The bridge prints a small screen for a person; read only the lines that say where we are. */
function readBridgeLine(line) {
  const text = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
  if (!text) return;
  const pair = /code=([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(text);
  if (pair) {
    publish({ state: "pairing", code: pair[1], pairUrl: `https://solina.suly.cloud/connect?code=${pair[1]}`, note: "" });
    return;
  }
  if (text.includes("متصل ✓")) {
    const device = /الجهاز\s+([^\n]+)/.exec(bridgeOut);
    publish({ state: "connected", note: "", device: device ? device[1].trim() : status.device });
    return;
  }
  if (text.includes("مستني موافقتك في الشات")) {
    publish({ state: "waiting", note: "مستني موافقتك في الشات" });
    return;
  }
  if (text.includes("الاتصال اتقطع")) {
    publish({ state: "retrying", note: "الاتصال اتقطع، بحاول تاني" });
    return;
  }
  if (text.includes("الجهاز اتفصل") || text.includes("بنفصل")) {
    publish({ state: "off", note: "" });
    return;
  }
  if (text.includes("الأماكن المسموح بيها")) {
    const roots = /الأماكن المسموح بيها:\s*(.+)$/.exec(text);
    if (roots) publish({ note: "" , roots: roots[1].trim() });
  }
}

function startBridge() {
  if (bridge) return;
  const file = bridgePath();
  publish({ state: "starting", note: "" });
  bridge = spawn(process.execPath, [file, "--no-open"], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const eat = (chunk) => {
    bridgeOut = (bridgeOut + chunk.toString("utf8")).slice(-4000);
    chunk.toString("utf8").split(/\r?\n/).forEach(readBridgeLine);
  };
  bridge.stdout.on("data", eat);
  bridge.stderr.on("data", eat);
  bridge.on("exit", (code) => {
    bridge = null;
    if (quitting) return;
    publish({ state: "off", note: `البرنامج وقف (${code ?? "؟"})` });
    // A bridge that dies on its own is restarted once a minute; a person closing the app is not.
    setTimeout(() => { if (!quitting) startBridge(); }, 60_000);
  });
}

function stopBridge() {
  if (!bridge) return;
  const child = bridge;
  bridge = null;
  try { child.kill(); } catch { /* already gone */ }
}

async function pairedBefore() {
  try {
    const state = JSON.parse(await readFile(STATE_FILE, "utf8"));
    return Boolean(state && state.device_token);
  } catch {
    return false;
  }
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 420,
    minHeight: 560,
    backgroundColor: "#0f172a",
    title: "Solina",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false },
  });

  view = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false } });
  win.contentView.addChildView(view);
  layout();
  win.on("resize", layout);

  view.webContents.on("did-finish-load", () => {
    if (win && !win.isDestroyed()) win.webContents.send("view-loaded", view.webContents.getURL());
  });

  await win.loadFile(path.join(__dirname, "shell", "index.html"));
  view.webContents.loadURL(SITE);

  // Closing the window means closing the connection: the bridge is this app's child.
  win.on("close", () => { quitting = true; stopBridge(); });
}

ipcMain.handle("status:get", () => status);

ipcMain.handle("copy:code", () => {
  if (status.code) clipboard.writeText(status.code);
  return Boolean(status.code);
});

ipcMain.handle("pair:open", () => {
  if (!view) return false;
  if (status.pairUrl) view.webContents.loadURL(status.pairUrl);
  else view.webContents.loadURL(SITE);
  return true;
});

ipcMain.handle("site:open", () => {
  if (view) view.webContents.loadURL(SITE);
  return true;
});

/** Press «اربط الجهاز ده» from the app: the session is the one already signed in in this window. */
ipcMain.handle("pair:confirm", async () => {
  if (!status.code) return { ok: false, reason: "no_code" };
  const token = await view.webContents
    .executeJavaScript(
      `(() => { try { const raw = localStorage.getItem("sb-razvryvazmqvvqkzetuo-auth-token");
        if (!raw) return null; const parsed = JSON.parse(raw); return parsed && parsed.access_token ? parsed.access_token : null;
      } catch (error) { return null; } })()`,
      true,
    )
    .catch(() => null);
  if (!token) return { ok: false, reason: "sign_in_required" };
  try {
    const res = await fetch(`${RELAY}/v1/pair/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ code: status.code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, reason: res.status === 401 ? "session_expired" : (data.message || "failed") };
    }
    const name = (data.device && data.device.name) || "";
    publish({ state: "connected", device: name, note: "" });
    return { ok: true, device: name };
  } catch (error) {
    return { ok: false, reason: String(error && error.message ? error.message : error) };
  }
});

ipcMain.handle("bridge:restart", () => { stopBridge(); startBridge(); return true; });

ipcMain.handle("link:open", (_event, url) => {
  if (typeof url === "string" && /^https:\/\//.test(url)) shell.openExternal(url);
  return true;
});

app.whenReady().then(async () => {
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.on("second-instance", () => { if (win) { win.show(); win.focus(); } });

  await createWindow();
  if (await pairedBefore()) publish({ state: "starting", note: "" });
  startBridge();

  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { quitting = true; stopBridge(); app.quit(); });
app.on("before-quit", () => { quitting = true; stopBridge(); });
