// Node entry for the relay: one file, no dependencies.
//
//   node relay/server.mjs --port 8787 --public-url http://127.0.0.1:8787
//
// In production this same core is served by supabase/functions/device-relay (Deno), and the
// only thing that changes is how `identify` learns who the person is: a Supabase JWT there,
// a local demo identity here.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRelay, consoleChat, telegramChat } from "../../supabase/functions/_shared/device_bridge/core.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const port = Number(arg("port", process.env.PORT ?? 8787));
const publicUrl = arg("public-url", process.env.SOLINA_PUBLIC_URL ?? `http://127.0.0.1:${port}`);
const quiet = process.argv.includes("--quiet");

// The chat the approval card lands in. Telegram when a bot token and chat id are given,
// the log otherwise — the card is identical either way.
const chat = process.env.SOLINA_TELEGRAM_TOKEN && process.env.SOLINA_TELEGRAM_CHAT_ID
  ? telegramChat({ token: process.env.SOLINA_TELEGRAM_TOKEN, chatId: process.env.SOLINA_TELEGRAM_CHAT_ID })
  : consoleChat({ log: quiet ? () => {} : console.log });

/**
 * Reference identity. The pairing page carries a local session cookie; a real deployment
 * replaces this with verification of the signed-in account's token, which is the one thing
 * that must not be stubbed when this goes live.
 */
async function identify(request) {
  const header = request.headers.get("x-solina-user");
  if (header) return { user_id: String(header) };
  const cookie = request.headers.get("cookie") ?? "";
  const m = cookie.match(/(?:^|;\s*)solina_user=([^;]+)/);
  if (m) return { user_id: decodeURIComponent(m[1]) };
  return null;
}

const relay = createRelay({ chat, identify, config: { publicUrl } });

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", publicUrl);

  if (req.method === "GET" && (url.pathname === "/connect" || url.pathname === "/connect/")) {
    const html = await readFile(join(here, "connect.html"), "utf8");
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      // The demo session the page's button needs. A real deployment sets this after sign-in.
      "set-cookie": "solina_user=demo; Path=/; HttpOnly; SameSite=Lax",
    });
    res.end(html);
    return;
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    res.writeHead(302, { location: "/connect" });
    res.end();
    return;
  }

  // Everything else is the relay protocol.
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const bodyBuffer = Buffer.concat(chunks);

  const request = new Request(url.toString(), {
    method: req.method,
    headers: Object.fromEntries(
      Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v ?? "")]),
    ),
    body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : bodyBuffer,
  });

  try {
    const response = await relay.handle(request);
    const headers = Object.fromEntries(response.headers.entries());
    res.writeHead(response.status, headers);
    const buffer = Buffer.from(await response.arrayBuffer());
    res.end(buffer);
    if (!quiet && url.pathname.startsWith("/v1/")) {
      console.log(`${req.method} ${url.pathname} → ${response.status}`);
    }
  } catch (error) {
    console.error("relay error", error);
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "internal", message: String(error?.message ?? error) }));
  }
});

server.listen(port, () => {
  console.log(`Solina relay listening on ${publicUrl}`);
  console.log(`Pairing page: ${publicUrl}/connect`);
});
