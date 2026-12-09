#!/usr/bin/env bash
# Turns the Telegram channel on, in one step, once the bot token exists.
#
# The token is read from a file the vault wrote (mode 0600) and is never echoed,
# never put on a command line, and never written into the repository. The webhook
# secret Telegram echoes back is derived from the token, so there is no second
# secret to keep.
#
#   TELEGRAM_TOKEN_FILE=~/.vault/telegram-bot-token-xxxx/password \
#     scripts/telegram/configure.sh
#
# Needs the Supabase CLI logged in with access to the project (SUPABASE_ACCESS_TOKEN
# or `supabase login`).

set -euo pipefail

PROJECT_REF="${SUPABASE_PROJECT_REF:-razvryvazmqvvqkzetuo}"
APP_URL="${TELEGRAM_APP_URL:-https://eslammohamedk123450-netizen.github.io/smsm-ai/}"
TOKEN_FILE="${TELEGRAM_TOKEN_FILE:-}"
FUNCTION_URL="https://${PROJECT_REF}.supabase.co/functions/v1/telegram-webhook"

if [[ "${1:-}" == "--status" ]]; then
  if [[ -z "$TOKEN_FILE" || ! -r "$TOKEN_FILE" ]]; then
    echo "Set TELEGRAM_TOKEN_FILE to the vault file holding the token." >&2
    exit 1
  fi
  TELEGRAM_TOKEN="$(tr -d '\r\n' < "$TOKEN_FILE")" python3 - <<'PY'
import json, os, urllib.request
token = os.environ["TELEGRAM_TOKEN"]
with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/getWebhookInfo", timeout=20) as response:
    payload = json.load(response)
info = payload.get("result", {})
print("webhook url:", info.get("url") or "(none)")
print("pending updates:", info.get("pending_update_count", 0))
if info.get("last_error_message"):
    print("last error:", info["last_error_message"])
PY
  exit 0
fi

if [[ -z "$TOKEN_FILE" || ! -r "$TOKEN_FILE" ]]; then
  echo "Set TELEGRAM_TOKEN_FILE to the vault file holding the token (mode 0600)." >&2
  exit 1
fi

TOKEN="$(tr -d '\r\n' < "$TOKEN_FILE")"
if [[ ! "$TOKEN" =~ ^[0-9]{6,}:[A-Za-z0-9_-]{30,}$ ]]; then
  echo "That file does not look like a BotFather token; nothing was changed." >&2
  exit 1
fi

if [[ "${TELEGRAM_DRY_RUN:-}" == "1" ]]; then
  echo "dry run: token looks right; would set secrets, deploy telegram-webhook,"
  echo "set the bot profile (name, description, commands) and register the webhook."
  exit 0
fi

SECRET="$(printf '%s' "$TOKEN" | sha256sum | awk '{print $1}')"

umask 077
ENV_FILE="$(mktemp)"
trap 'rm -f "$ENV_FILE"' EXIT
{
  printf 'TELEGRAM_BOT_TOKEN=%s\n' "$TOKEN"
  printf 'TELEGRAM_WEBHOOK_SECRET=%s\n' "$SECRET"
  printf 'TELEGRAM_APP_URL=%s\n' "$APP_URL"
} > "$ENV_FILE"

echo "1/4  setting function secrets (values are not printed)"
supabase secrets set --env-file "$ENV_FILE" --project-ref "$PROJECT_REF"

echo "2/4  deploying the function"
supabase functions deploy telegram-webhook --project-ref "$PROJECT_REF" --no-verify-jwt

echo "3/4  setting the bot profile: name, description, commands"
TELEGRAM_TOKEN="$TOKEN" python3 - <<'PY_PROFILE'
import json, os, urllib.parse, urllib.request

token = os.environ["TELEGRAM_TOKEN"]
NAME = "سولينا"
SHORT = "سولينا، مساعد Suly على تليجرام."
DESCRIPTION = (
    "سولينا، مساعدك في Suly: اسأل وأنا أرد عليك بنفس ذاكرة حسابك ومهاراته. "
    "اضغط Start واربط حسابك مرة واحدة، وبعدها كل حاجة من هنا."
)
COMMANDS = [
    {"command": "new", "description": "محادثة جديدة"},
    {"command": "link", "description": "ربط حسابك"},
    {"command": "account", "description": "الحساب المربوط"},
    {"command": "unlink", "description": "فصل الحساب"},
    {"command": "help", "description": "اللي أقدر أعمله"},
]


BASE = os.environ.get("TELEGRAM_API_BASE", "https://api.telegram.org")


def call(method, **fields):
    data = {}
    for key, value in fields.items():
        data[key] = json.dumps(value, ensure_ascii=False) if isinstance(value, (list, dict)) else value
    body = urllib.parse.urlencode(data).encode()
    request = urllib.request.Request(f"{BASE}/bot{token}/{method}", data=body)
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            payload = json.load(response)
    except Exception as error:  # noqa: BLE001 - report, never abort the deploy
        print(f"{method}: {error}")
        return
    print(f"{method}:", "ok" if payload.get("ok") else payload.get("description"))


call("setMyName", name=NAME)
call("setMyShortDescription", short_description=SHORT)
call("setMyDescription", description=DESCRIPTION)
call("setMyCommands", commands=COMMANDS)
PY_PROFILE

echo "4/4  registering the webhook with Telegram"
TELEGRAM_TOKEN="$TOKEN" TELEGRAM_SECRET="$SECRET" FUNCTION_URL="$FUNCTION_URL" python3 - <<'PY'
import json, os, urllib.parse, urllib.request
token = os.environ["TELEGRAM_TOKEN"]
body = urllib.parse.urlencode({
    "url": os.environ["FUNCTION_URL"],
    "secret_token": os.environ["TELEGRAM_SECRET"],
    "allowed_updates": json.dumps(
        ["message", "edited_message", "callback_query"]
    ),
    "drop_pending_updates": "false",
}).encode()
request = urllib.request.Request(f"https://api.telegram.org/bot{token}/setWebhook", data=body)
with urllib.request.urlopen(request, timeout=20) as response:
    payload = json.load(response)
print("webhook:", "registered" if payload.get("ok") else payload.get("description"))
PY

echo "5/5  checking /health (no value is printed)"
FUNCTION_URL="$FUNCTION_URL" python3 - <<'PY_HEALTH'
import json, os, urllib.request

with urllib.request.urlopen(os.environ["FUNCTION_URL"] + "/health", timeout=20) as response:
    body = json.load(response)
checks = body.get("checks") or {}
print("configured:", body.get("configured"), "-", body.get("reason"))
for name, ok in checks.items():
    print(f"  {name}: {'ok' if ok else 'MISSING'}")
if not checks.get("service_role_key"):
    print()
    print("STOP: SUPABASE_SERVICE_ROLE_KEY is not in the function's environment.")
    print("Linked messages cannot be answered until it is. Nothing else was changed.")
    raise SystemExit(1)
if not body.get("configured"):
    raise SystemExit(1)
PY_HEALTH

echo
echo "Done. Open the bot in Telegram and press Start."
echo "Check it any time with: TELEGRAM_TOKEN_FILE=... scripts/telegram/configure.sh --status"
