/**
 * The linking page.
 *
 * Telegram hands a bot a numeric id and a display name - never a phone number or
 * an email - so a Telegram account has to be tied to an smsm-ai account once.
 * This page is that one step: the bot mints a single-use secret, the user opens
 * the page, signs in to smsm-ai there, and the page hands the resulting access
 * token back to complete the link.
 *
 * The password never reaches this service: the page posts it straight to the
 * project's auth endpoint and only the access token comes back here.
 */

export interface LinkPageOptions {
  secret: string;
  firstName: string | null;
  username: string | null;
  supabaseUrl: string;
  anonKey: string;
  completeUrl: string;
  callbackUrl: string;
  ttlMinutes: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function jsonForScript(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(
    />/g,
    "\\u003e",
  );
}

const STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #0b0d12; color: #e8eaf0;
    font: 16px/1.6 -apple-system, "Segoe UI", "Noto Naskh Arabic", "Cairo", system-ui, sans-serif; }
  main { width: min(420px, calc(100vw - 32px)); background: #12151d; border: 1px solid #1f2431;
    border-radius: 20px; padding: 28px 24px; box-shadow: 0 24px 60px rgba(0,0,0,.45); }
  h1 { font-size: 20px; margin: 0 0 6px; font-weight: 600; }
  p { margin: 0 0 14px; color: #9aa3b2; font-size: 14px; }
  .who { display: inline-block; margin-bottom: 18px; padding: 6px 12px; border-radius: 999px;
    background: #1a1f2b; color: #cfd6e4; font-size: 13px; direction: ltr; }
  .google { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%;
    padding: 12px; border-radius: 12px; border: 1px solid #2a3140; background: #fff; color: #1b1b1b;
    font-weight: 600; font-size: 15px; text-decoration: none; }
  .sep { display: flex; align-items: center; gap: 10px; color: #5d6675; font-size: 12px; margin: 18px 0; }
  .sep::before, .sep::after { content: ""; flex: 1; height: 1px; background: #232937; }
  label { display: block; font-size: 13px; color: #9aa3b2; margin: 0 0 6px; }
  input { width: 100%; padding: 12px 14px; margin-bottom: 12px; border-radius: 12px;
    border: 1px solid #2a3140; background: #0d1017; color: #e8eaf0; font-size: 15px; direction: ltr; }
  input:focus { outline: none; border-color: #4f7cff; }
  button { width: 100%; padding: 13px; border: 0; border-radius: 12px; background: #4f7cff; color: #fff;
    font-size: 15px; font-weight: 600; cursor: pointer; }
  button[disabled] { opacity: .55; cursor: default; }
  .note { margin-top: 16px; font-size: 12px; color: #6b7385; }
  .status { margin-top: 14px; font-size: 14px; min-height: 22px; }
  .status.error { color: #ff7b7b; }
  .status.ok { color: #5ddba0; }
  .hidden { display: none; }
`;

const CLIENT_SCRIPT = `
  const cfg = { secret: SECRET, supabaseUrl: SUPABASE_URL, anonKey: ANON_KEY, completeUrl: COMPLETE_URL };
  const statusEl = document.getElementById("status");
  const form = document.getElementById("form");
  const submit = document.getElementById("submit");

  function show(message, kind) {
    statusEl.textContent = message;
    statusEl.className = "status " + (kind || "");
  }

  async function complete(accessToken) {
    const response = await fetch(cfg.completeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t: cfg.secret, access_token: accessToken }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok !== true) {
      throw new Error(payload.message || "تعذر إتمام الربط.");
    }
    form.classList.add("hidden");
    document.getElementById("google").classList.add("hidden");
    document.querySelector(".sep").classList.add("hidden");
    show("تم الربط. ارجع لتليجرام وهتلاقي رسالة تأكيد.", "ok");
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;
    if (!email || !password) { show("اكتب الإيميل والباسورد.", "error"); return; }
    submit.disabled = true;
    show("بنسجّل الدخول…");
    try {
      const response = await fetch(cfg.supabaseUrl + "/auth/v1/token?grant_type=password", {
        method: "POST",
        headers: { apikey: cfg.anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.access_token) {
        throw new Error("الإيميل أو الباسورد مش مظبوطين.");
      }
      await complete(payload.access_token);
    } catch (error) {
      show(error.message || "حصلت مشكلة، جرّب تاني.", "error");
    } finally {
      submit.disabled = false;
    }
  });
`;

export function renderLinkPage(options: LinkPageOptions): string {
  const who = [
    options.firstName,
    options.username ? `@${options.username}` : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
  const googleUrl =
    `${options.supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${
      encodeURIComponent(options.callbackUrl)
    }`;
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>ربط حساب smsm-ai</title>
<style>${STYLE}</style>
</head>
<body>
<main>
  <h1>ربط حساب smsm-ai</h1>
  <p>هتربط حسابك في smsm-ai بحساب تليجرام ده. بعد كده البوت يرد عليك بنفس الوكيل وبنفس بيانات حسابك.</p>
  <div class="who">${escapeHtml(who || "Telegram")}</div>
  <a id="google" class="google" href="${
    escapeHtml(googleUrl)
  }">المتابعة بحساب Google</a>
  <div class="sep">أو</div>
  <form id="form" novalidate>
    <label for="email">إيميل حساب smsm-ai</label>
    <input id="email" type="email" autocomplete="username" inputmode="email" required>
    <label for="password">الباسورد</label>
    <input id="password" type="password" autocomplete="current-password" required>
    <button id="submit" type="submit">اربط الحساب</button>
  </form>
  <div id="status" class="status"></div>
  <p class="note">اللينك ده بينفع مرة واحدة، وبيخلص بعد ${options.ttlMinutes} دقيقة. الباسورد بيتبعت لسيرفر smsm-ai نفسه ومش بيوصل للبوت.</p>
</main>
<script>
${
    CLIENT_SCRIPT.replace("SECRET", jsonForScript(options.secret))
      .replace("SUPABASE_URL", jsonForScript(options.supabaseUrl))
      .replace("ANON_KEY", jsonForScript(options.anonKey))
      .replace("COMPLETE_URL", jsonForScript(options.completeUrl))
  }
</script>
</body>
</html>`;
}

/**
 * Google returns the session in the URL fragment, which never reaches a server.
 * This page reads it, forwards only the access token, and strips the fragment so
 * the token does not sit in the address bar or the history.
 */
export function renderCallbackPage(
  options: { secret: string; completeUrl: string },
): string {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>ربط حساب smsm-ai</title>
<style>${STYLE}</style>
</head>
<body>
<main>
  <h1>لحظة واحدة…</h1>
  <p>بنجهّز الربط.</p>
  <div id="status" class="status"></div>
</main>
<script>
const secret = ${jsonForScript(options.secret)};
const completeUrl = ${jsonForScript(options.completeUrl)};
const statusEl = document.getElementById("status");
function show(message, kind) { statusEl.textContent = message; statusEl.className = "status " + (kind || ""); }
(async () => {
  const params = new URLSearchParams((location.hash || "").replace(/^#/, ""));
  const accessToken = params.get("access_token");
  if (!accessToken) {
    show("الدخول مكتملش. ارجع لتليجرام وابعت /link تاني.", "error");
    return;
  }
  history.replaceState(null, "", location.pathname + "?t=" + encodeURIComponent(secret));
  try {
    const response = await fetch(completeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t: secret, access_token: accessToken }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok !== true) throw new Error(payload.message || "تعذر إتمام الربط.");
    show("تم الربط. ارجع لتليجرام وهتلاقي رسالة تأكيد.", "ok");
  } catch (error) {
    show(error.message || "حصلت مشكلة، جرّب تاني.", "error");
  }
})();
</script>
</body>
</html>`;
}
