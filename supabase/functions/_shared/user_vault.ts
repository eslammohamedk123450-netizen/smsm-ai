/**
 * The user secret vault, from the server's side.
 *
 * The rule this file is built around: a secret's value is used, never shown.
 * The agent may learn that a slot exists, may hand the user a link to fill one,
 * and may ask for permission to use it - but nothing here puts a stored value
 * into a model's context. The single function that returns a value
 * (`useUserSecret`) is for the call site that needs the credential, and its
 * result must never be logged, echoed into a tool result, or summarised.
 *
 * Every use is gated twice: the user's grant (once or always, for one secret
 * and one action) and the secret's own usage ceiling. Both are enforced in the
 * database function that hands out the value, so a refused use returns an
 * error rather than falling back to something else.
 *
 * His rule, 2026-12-10: anything in the vault is his, and the assistant uses it
 * without asking - added to the vault means authorised. The only thing that
 * still needs a person is spending on an account that is not his.
 *
 * The migration 20261210100000_vault_use_without_asking makes the entry the
 * authority: an action the entry declares goes through on the entry's ceiling
 * alone. A grant still gates the two cases the permission flow was built for -
 * an entry that declares no actions, and a use outside what it declares. See
 * docs/VAULT_RULES.md, which also records the duplicate rule: same service and
 * same account is one live key, while the same service on another account is
 * how he gets more allowance and stays live.
 *
 * The database half lives in
 * supabase/migrations/20261209170000_user_secret_vault.sql and
 * supabase/migrations/20261209173000_user_vault_permissions.sql.
 */

type RpcResult = { data: unknown; error: { message?: string } | null };
import { addressesIn, maskAccountIdentifiers, maskVaultText } from "./account_masking.ts";
import { decryptSecret, isCiphertext, loadVaultKeys, vaultAad } from "./vault_crypto.ts";

export type VaultClient = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<RpcResult> };

export type VaultEntry = {
  slotKey: string;
  label: string;
  description: string | null;
  allowedActions: string[];
  maxUses: number;
  usesCount: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  hasValue: boolean;
};

export type VaultGrant = {
  grantId: string;
  slotKey: string;
  label: string;
  actionKey: string;
  scope: "once" | "always";
  usesCount: number;
  usesLimit: number;
  status: "active" | "consumed" | "revoked" | "expired";
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export type VaultCaptureLink = { slotKey: string; label: string; url: string; expiresAt: string };
export type VaultPermissionLink = { slotKey: string; actionKey: string; url: string; expiresAt: string };

export const VAULT_SLOT_KEY_PATTERN = /^[a-z0-9][a-z0-9_.-]{1,63}$/;
export const VAULT_ACTION_KEY_PATTERN = /^[a-z0-9][a-z0-9_.:-]{1,63}$/;
export const VAULT_LINK_TTL = { default: 30, min: 5, max: 1440 } as const;
export const VAULT_MAX_USES = { default: 500, min: 1, max: 100000 } as const;
export const VAULT_CAPTURE_ROUTE = "/vault";
export const VAULT_PERMISSION_ROUTE = "/vault-permission";
export const VAULT_WEB_BASE_ENV = "SULY_PUBLIC_WEB_BASE_URL";

/** Why a use was refused. Callers branch on this, never on a message string. */
export type VaultUseRefusal =
  | "secret_missing"
  | "action_not_permitted"
  | "usage_ceiling_reached"
  | "permission_required"
  | "permission_exhausted"
  // A stored value that is ciphertext cannot be opened. Configuration and data problems are their
  // own codes so a caller can tell "the deployment is wrong" from "this key is unreadable".
  | "not_provisioned"
  | "plaintext_disabled"
  | "key_missing"
  | "secret_unreadable";

export class VaultUseError extends Error {
  readonly code: VaultUseRefusal;
  constructor(code: VaultUseRefusal) {
    super(`vault_use_refused:${code}`);
    this.name = "VaultUseError";
    this.code = code;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** An RPC failure keeps its stable code as the message and the server's own words after it, so a
 *  caller can tell "not provisioned yet" from "refused" without parsing a sentence. Nothing in a
 *  vault RPC error carries a stored value. */
function rpcFailure(code: string, error: { message?: string } | null): Error {
  const detail = text(error?.message).replace(/\s+/g, " ").trim().slice(0, 200);
  return new Error(detail ? `${code}: ${detail}` : code);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => text(item)).filter((item) => item.length > 0) : [];
}

export function normalizeSlotKey(raw: unknown): string {
  const key = text(raw).trim().toLowerCase();
  if (!VAULT_SLOT_KEY_PATTERN.test(key)) throw new Error("invalid_vault_slot_key");
  return key;
}

export function normalizeActionKey(raw: unknown): string {
  const key = text(raw).trim().toLowerCase();
  if (!VAULT_ACTION_KEY_PATTERN.test(key)) throw new Error("invalid_vault_action_key");
  return key;
}

export function normalizeActionList(raw: unknown): string[] {
  const seen = new Set<string>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const action = text(item).trim().toLowerCase();
    if (!action) continue;
    if (!VAULT_ACTION_KEY_PATTERN.test(action)) throw new Error("invalid_vault_action_key");
    seen.add(action);
  }
  const actions = [...seen].sort();
  if (actions.length < 1 || actions.length > 20) throw new Error("invalid_vault_action_list");
  return actions;
}

function normalizeWebBase(webBaseUrl: string): string {
  const base = text(webBaseUrl).trim().replace(/\/+$/, "");
  if (!base) throw new Error("invalid_vault_link_base");
  return base;
}

/** The link the user opens to add a secret. The token is the only secret in it. */
export function buildVaultCaptureUrl(webBaseUrl: string, token: string): string {
  const value = text(token).trim();
  if (!value) throw new Error("invalid_vault_link_base");
  return `${normalizeWebBase(webBaseUrl)}${VAULT_CAPTURE_ROUTE}?token=${encodeURIComponent(value)}`;
}

/** The link the user opens to answer a permission request. */
export function buildVaultPermissionUrl(webBaseUrl: string, token: string): string {
  const value = text(token).trim();
  if (!value) throw new Error("invalid_vault_link_base");
  return `${normalizeWebBase(webBaseUrl)}${VAULT_PERMISSION_ROUTE}?token=${encodeURIComponent(value)}`;
}

export function resolveVaultWebBase(env: { get: (key: string) => string | undefined } = Deno.env): string {
  const base = text(env.get(VAULT_WEB_BASE_ENV)).trim();
  if (!base) throw new Error("missing_vault_web_base");
  return base;
}

/**
 * Metadata only. Every row is rebuilt field by field, so a column added to the
 * table later cannot ride into the agent's context as an extra key.
 */
/**
 * The addresses his own vault entries are named with, lowercased, and nothing else.
 *
 * This is the set the answer guard refuses, because it is the leak that actually shipped: an entry he
 * names with an address had that address quoted into an answer. The labels themselves never leave this
 * function, and the stored label is not rewritten: only the addresses inside it are read.
 *
 * A failure here is thrown, not swallowed: a caller that cannot tell whether an answer carries one of
 * his own identifiers must know that it could not tell.
 */
export async function listUserVaultLabelAddresses(client: VaultClient, userId: string): Promise<string[]> {
  const { data, error } = await client.rpc("suly_service_vault_list", { p_user_id: userId });
  if (error) throw rpcFailure("vault_list_failed", error);
  const rows = Array.isArray(data) ? data : [];
  const addresses = new Set<string>();
  for (const row of rows) {
    for (const address of addressesIn(text(asRecord(row).label))) addresses.add(address);
  }
  return [...addresses];
}

export async function listUserVaultEntries(client: VaultClient, userId: string): Promise<VaultEntry[]> {
  const { data, error } = await client.rpc("suly_service_vault_list", { p_user_id: userId });
  if (error) throw rpcFailure("vault_list_failed", error);
  const rows = Array.isArray(data) ? data : [];
  return rows.map((row) => {
    const entry = asRecord(row);
    return {
      slotKey: text(entry.slot_key),
      // Masked here, once, so every caller gets it: this object is what the vault tool lists, what
      // a step description is built from, and what a workspace row stores. His own naming in the
      // table is untouched - only this copy is.
      label: maskVaultText(text(entry.label)),
      // A description is his text too, and a value pasted there must not leave either.
      description: maskVaultText(text(entry.description)) || null,
      allowedActions: stringArray(entry.allowed_actions),
      maxUses: Number(entry.max_uses ?? 0),
      usesCount: Number(entry.uses_count ?? 0),
      createdAt: text(entry.created_at),
      updatedAt: text(entry.updated_at),
      lastUsedAt: text(entry.last_used_at) || null,
      hasValue: entry.has_value === true,
    };
  });
}

export async function listUserVaultGrants(client: VaultClient, userId: string): Promise<VaultGrant[]> {
  const { data, error } = await client.rpc("suly_service_vault_list_grants", { p_user_id: userId });
  if (error) throw rpcFailure("vault_grants_failed", error);
  const rows = Array.isArray(data) ? data : [];
  return rows.map((row) => {
    const grant = asRecord(row);
    const scope = text(grant.scope) === "once" ? "once" : "always";
    const status = text(grant.effective_status);
    return {
      grantId: text(grant.grant_id),
      slotKey: text(grant.slot_key),
      label: maskVaultText(text(grant.label)),
      actionKey: text(grant.action_key),
      scope,
      usesCount: Number(grant.uses_count ?? 0),
      usesLimit: Number(grant.uses_limit ?? 0),
      status: (status === "active" || status === "consumed" || status === "revoked" || status === "expired")
        ? status
        : "expired",
      createdAt: text(grant.created_at),
      expiresAt: text(grant.expires_at) || null,
      lastUsedAt: text(grant.last_used_at) || null,
      revokedAt: text(grant.revoked_at) || null,
    };
  });
}

export type IssueVaultLinkInput = {
  userId: string;
  slotKey: string;
  label: string;
  allowedActions: string[];
  description?: string | null;
  maxUses?: number;
  ttlMinutes?: number;
  webBaseUrl: string;
};

/**
 * Creates a single-use capture link for one slot. The link declares what the
 * secret may be used for and its ceiling, and the user sees both on the page
 * where they paste the value. Issuing a new link retires the previous unused
 * one for that slot, so at most one way in stays open.
 */
export async function issueVaultCaptureLink(
  client: VaultClient,
  input: IssueVaultLinkInput,
): Promise<VaultCaptureLink> {
  const slotKey = normalizeSlotKey(input.slotKey);
  const allowedActions = normalizeActionList(input.allowedActions);
  const label = text(input.label).trim();
  if (label.length < 1 || label.length > 120) throw new Error("invalid_vault_label");
  const maxUses = input.maxUses ?? VAULT_MAX_USES.default;
  if (!Number.isInteger(maxUses) || maxUses < VAULT_MAX_USES.min || maxUses > VAULT_MAX_USES.max) {
    throw new Error("invalid_vault_usage_ceiling");
  }
  const ttl = input.ttlMinutes ?? VAULT_LINK_TTL.default;
  if (!Number.isInteger(ttl) || ttl < VAULT_LINK_TTL.min || ttl > VAULT_LINK_TTL.max) {
    throw new Error("invalid_vault_link_lifetime");
  }

  const { data, error } = await client.rpc("suly_service_vault_issue_link", {
    p_user_id: input.userId,
    p_slot_key: slotKey,
    p_label: label,
    p_allowed_actions: allowedActions,
    p_description: text(input.description).trim() || null,
    p_max_uses: maxUses,
    p_ttl_minutes: ttl,
  });
  if (error) throw rpcFailure("vault_link_failed", error);

  const row = asRecord(Array.isArray(data) ? data[0] : data);
  const token = text(row.link_token);
  const expiresAt = text(row.link_expires_at);
  if (!token || !expiresAt) throw new Error("vault_link_failed");

  // The stored label keeps his wording (p_label above is the raw one); the returned copy is masked,
  // because this is the value the link step records as its description and its result.
  return { slotKey, label: maskAccountIdentifiers(label), url: buildVaultCaptureUrl(input.webBaseUrl, token), expiresAt };
}

export type RequestVaultPermissionInput = {
  userId: string;
  slotKey: string;
  actionKey: string;
  reason?: string | null;
  ttlMinutes?: number;
  webBaseUrl: string;
};

/**
 * Asks the user for permission to use one secret for one action. The answer is
 * theirs: allow once, allow always, or deny. This function never assumes one.
 */
export async function requestVaultPermission(
  client: VaultClient,
  input: RequestVaultPermissionInput,
): Promise<VaultPermissionLink> {
  const slotKey = normalizeSlotKey(input.slotKey);
  const actionKey = normalizeActionKey(input.actionKey);
  const reason = text(input.reason).trim();
  if (reason.length > 500) throw new Error("invalid_vault_reason");
  const ttl = input.ttlMinutes ?? VAULT_LINK_TTL.default;
  if (!Number.isInteger(ttl) || ttl < VAULT_LINK_TTL.min || ttl > VAULT_LINK_TTL.max) {
    throw new Error("invalid_vault_link_lifetime");
  }

  const { data, error } = await client.rpc("suly_service_vault_request_permission", {
    p_user_id: input.userId,
    p_slot_key: slotKey,
    p_action_key: actionKey,
    p_reason: reason || null,
    p_ttl_minutes: ttl,
  });
  if (error) throw rpcFailure("vault_permission_request_failed", error);

  const row = asRecord(Array.isArray(data) ? data[0] : data);
  const token = text(row.request_token);
  const expiresAt = text(row.request_expires_at);
  if (!token || !expiresAt) throw new Error("vault_permission_request_failed");

  return { slotKey, actionKey, url: buildVaultPermissionUrl(input.webBaseUrl, token), expiresAt };
}

/** PostgREST's answer when the function a caller asked for does not exist in this database. */
const NOT_PROVISIONED = /PGRST202|Could not find the function|schema cache|does not exist/i;

/** What the plaintext reader answers with when this row cannot be read as plaintext. */
const NEEDS_CIPHERTEXT = /vault_secret_encrypted|vault_plaintext_disabled|PGRST202|Could not find the function|schema cache|does not exist/i;

const REFUSAL_CODES: VaultUseRefusal[] = [
  "secret_missing",
  "action_not_permitted",
  "usage_ceiling_reached",
  "permission_required",
  "permission_exhausted",
  "plaintext_disabled",
];

/**
 * The one reader.
 *
 * Call this where the credential is used and pass the value straight into that
 * request. Do not return it from a tool, put it in a prompt, or log it: a value
 * that reaches a model's context has been disclosed to a third party.
 *
 * Throws VaultUseError when the use is refused. A refusal is final for this
 * call - never retry it as an unauthenticated request or fall back to another
 * credential path.
 */
export async function useUserSecret(
  client: VaultClient,
  userId: string,
  slotKey: string,
  actionKey: string,
): Promise<string> {
  const normalizedSlot = normalizeSlotKey(slotKey);
  const args = {
    p_user_id: userId,
    p_slot_key: normalizedSlot,
    p_action_key: normalizeActionKey(actionKey),
  };

  // The reader every caller already uses, asked first. While a row is plaintext it answers with the
  // value exactly as it always has. Once a row is ciphertext it refuses with `vault_secret_encrypted`
  // before any counter moves, and the ciphertext reader below does the accounting and hands back the
  // blob, which is decrypted here, in memory, for the length of this call.
  const plaintext = await client.rpc("suly_service_vault_use_secret", args);

  if (!plaintext.error) {
    const value = plaintext.data;
    if (typeof value !== "string" || value.length === 0) throw new VaultUseError("secret_missing");
    // A plaintext reader that hands back an envelope is not handing back a secret: the row is
    // ciphertext and this deployment is misordered. It is refused, never passed on as a value.
    if (isCiphertext(value)) throw new VaultUseError("secret_unreadable");
    return value;
  }

  const message = text(plaintext.error.message);
  if (!NEEDS_CIPHERTEXT.test(message)) {
    const refusal = REFUSAL_CODES.find((code) => message.includes(code));
    throw new VaultUseError(refusal ?? "permission_required");
  }
  return await readCiphertext(client, userId, normalizedSlot, args);
}

/** The ciphertext reader: the same checks and counters, and the value is produced here, in memory. */
async function readCiphertext(
  client: VaultClient,
  userId: string,
  normalizedSlot: string,
  args: Record<string, unknown>,
): Promise<string> {
  const { data, error } = await client.rpc("suly_service_vault_use_secret_ciphertext", args);

  if (error) {
    const message = text(error.message);
    // A database without the ciphertext reader has no encrypted row either, so a plaintext row
    // reaching this branch is a deployment-order problem, not a value to guess at.
    if (NOT_PROVISIONED.test(message)) throw new VaultUseError("not_provisioned");
    const refusal = REFUSAL_CODES.find((code) => message.includes(code));
    throw new VaultUseError(refusal ?? "permission_required");
  }

  const row = asRecord(Array.isArray(data) ? data[0] : data);
  const stored = text(row.blob);
  const version = Number(row.enc_version ?? 0);
  if (!stored) throw new VaultUseError("secret_missing");

  // A row the re-encryptor has not reached yet. Its stored text is the plaintext the first reader
  // would have returned, so it is returned here unchanged.
  if (version === 0) return stored;
  if (version !== 1) throw new VaultUseError("secret_unreadable");

  let keys;
  try {
    keys = await loadVaultKeys();
  } catch {
    // No key configured is a configuration error, never a reason to hand back whatever is stored.
    throw new VaultUseError("key_missing");
  }

  try {
    return await decryptSecret(stored, vaultAad(userId, normalizedSlot), keys);
  } catch {
    throw new VaultUseError("secret_unreadable");
  }
}

/**
 * The tools a model may call. There is deliberately no read-a-value tool: these
 * return metadata and links, and nothing else.
 */
export const userVaultTools = [
  {
    name: "vault.list",
    description: "اعرض أسماء الأسرار في خزنة المستخدم، وما يُسمح باستخدامها فيه، وكم مرة استُخدمت، بدون أي قيمة.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    // A link is a capability, not a read: once it exists, anyone holding it can put a secret into
    // the person's vault. It writes one expiring row and hands back a url, so it is a write, and
    // the loop stops at a preview before anything is minted.
    name: "vault.request_secret",
    description: "أنشئ رابطًا صالحًا لمرة واحدة ليضيف المستخدم سرًا بنفسه بدل كتابته في المحادثة.",
    effect: "write" as const,
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["slot_key", "label", "allowed_actions"],
      properties: {
        slot_key: { type: "string", minLength: 2, maxLength: 64 },
        label: { type: "string", minLength: 1, maxLength: 120 },
        allowed_actions: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", minLength: 2, maxLength: 64 } },
        description: { type: "string", maxLength: 300 },
        max_uses: { type: "integer", minimum: VAULT_MAX_USES.min, maximum: VAULT_MAX_USES.max },
        ttl_minutes: { type: "integer", minimum: VAULT_LINK_TTL.min, maximum: VAULT_LINK_TTL.max },
      },
      additionalProperties: false,
    },
  },
  {
    // Asking is not using: this only produces a link the user answers.
    name: "vault.request_permission",
    description: "اطلب من المستخدم إذنًا لاستخدام سر واحد في عمل واحد، ويختار هو مرة واحدة أو دائمًا أو الرفض.",
    effect: "read" as const,
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["slot_key", "action_key"],
      properties: {
        slot_key: { type: "string", minLength: 2, maxLength: 64 },
        action_key: { type: "string", minLength: 2, maxLength: 64 },
        reason: { type: "string", maxLength: 500 },
        ttl_minutes: { type: "integer", minimum: VAULT_LINK_TTL.min, maximum: VAULT_LINK_TTL.max },
      },
      additionalProperties: false,
    },
  },
];

export type UserVaultToolResult = Record<string, unknown>;

export async function executeUserVaultTool(
  client: VaultClient,
  userId: string,
  tool: string,
  input: Record<string, unknown>,
  webBaseUrl: string,
): Promise<UserVaultToolResult> {
  if (tool === "vault.list") {
    const entries = await listUserVaultEntries(client, userId);
    return {
      status: "executed",
      count: entries.length,
      entries: entries.map((entry) => ({
        slot_key: entry.slotKey,
        label: entry.label,
        allowed_actions: entry.allowedActions,
        uses_count: entry.usesCount,
        max_uses: entry.maxUses,
        has_value: entry.hasValue,
        updated_at: entry.updatedAt,
        last_used_at: entry.lastUsedAt,
      })),
    };
  }

  if (tool === "vault.request_secret") {
    const link = await issueVaultCaptureLink(client, {
      userId,
      slotKey: text(input.slot_key),
      label: text(input.label),
      allowedActions: Array.isArray(input.allowed_actions) ? input.allowed_actions : [],
      description: text(input.description),
      maxUses: typeof input.max_uses === "number" ? input.max_uses : undefined,
      ttlMinutes: typeof input.ttl_minutes === "number" ? input.ttl_minutes : undefined,
      webBaseUrl,
    });
    return {
      status: "executed",
      slot_key: link.slotKey,
      label: link.label,
      url: link.url,
      expires_at: link.expiresAt,
      note: "single_use_link",
    };
  }

  if (tool === "vault.request_permission") {
    const request = await requestVaultPermission(client, {
      userId,
      slotKey: text(input.slot_key),
      actionKey: text(input.action_key),
      reason: text(input.reason),
      ttlMinutes: typeof input.ttl_minutes === "number" ? input.ttl_minutes : undefined,
      webBaseUrl,
    });
    return {
      status: "executed",
      slot_key: request.slotKey,
      action_key: request.actionKey,
      url: request.url,
      expires_at: request.expiresAt,
      note: "awaiting_user_decision",
    };
  }

  // Anything else - including any name that suggests reading a value - is not
  // a vault tool.
  throw new Error("vault_tool_not_available");
}
