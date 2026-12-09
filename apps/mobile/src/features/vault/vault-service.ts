import { supabase } from "../../lib/supabase/client";

/**
 * The vault screen's only data path.
 *
 * Every call here returns metadata, counts or a status - never a stored value.
 * The app has no RPC that can read one back, so a bug in this screen cannot
 * leak a secret: there is nothing to leak through.
 */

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
  /** adoption: the person chose this action when they adopted the key; approval: they allowed it after the agent asked. */
  grantedVia: "adoption" | "approval";
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export type VaultPermissionRequest = {
  requestId: string;
  slotKey: string;
  label: string;
  actionKey: string;
  reason: string | null;
  decision: string | null;
  state: string;
  createdAt: string;
  answeredAt: string | null;
  expiresAt: string;
};

export type VaultLinkPreview = {
  slotKey: string;
  label: string;
  description: string | null;
  allowedActions: string[];
  maxUses: number;
  expiresAt: string;
  state: "open" | "used" | "revoked" | "expired";
};

export type VaultPermissionPreview = {
  slotKey: string;
  label: string;
  actionKey: string;
  reason: string | null;
  expiresAt: string;
  state: string;
  usesCount: number;
  maxUses: number;
};

export type VaultLink = { url: string; expiresAt: string };

export type VaultDeposit = {
  depositId: string;
  partyLabel: string;
  service: string;
  account: string;
  note: string | null;
  valueLength: number;
  createdAt: string;
  state: "pending" | "adopted" | "discarded";
};

export type VaultDepositParty = {
  partyId: string;
  url: string;
  expiresAt: string;
  maxDeposits: number;
};

export type VaultDepositPartyRow = {
  partyId: string;
  label: string;
  createdAt: string;
  depositCount: number;
  maxDeposits: number;
  revokedAt: string | null;
};

export type VaultHandoffPreview = {
  label: string | null;
  expiresAt: string | null;
  state: "open" | "opened" | "expired" | "invalid";
};

const WEB_BASE = (process.env.EXPO_PUBLIC_WEB_BASE_URL ?? "").replace(/\/+$/, "");
/**
 * Where a link handed to the person has to point.
 *
 * `EXPO_PUBLIC_WEB_BASE_URL` is a path on the Pages build (`/smsm-ai`), which is right for
 * routing inside the app and useless in a link someone is sent. A link needs an absolute
 * origin, so the explicit base wins, then an absolute web base, then the origin this page
 * was served from.
 */
const LINK_BASE = (() => {
  const explicit = (process.env.EXPO_PUBLIC_VAULT_LINK_BASE ?? "").replace(/\/+$/, "");
  if (explicit) return explicit;
  if (/^https?:\/\//i.test(WEB_BASE)) return WEB_BASE;
  const origin = typeof globalThis.location?.origin === "string" ? globalThis.location.origin : "";
  if (origin && WEB_BASE) return `${origin}${WEB_BASE}`;
  return WEB_BASE;
})();

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function buildLink(path: string, token: string): string {
  return LINK_BASE ? `${LINK_BASE}${path}?token=${encodeURIComponent(token)}` : `${path}?token=${encodeURIComponent(token)}`;
}

export function buildCaptureLink(token: string): string {
  return buildLink("/vault", token);
}

export function buildPermissionLink(token: string): string {
  return buildLink("/vault-permission", token);
}

/** The one-time link a deposit credential is handed over with. */
export function buildHandoffLink(token: string): string {
  return buildLink("/vault-handoff", token);
}

export function slugifySlotKey(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 60);
  return slug.length >= 2 ? slug : "";
}

export const vaultService = {
  async list(): Promise<VaultEntry[]> {
    const { data, error } = await supabase.rpc("suly_vault_list_self");
    if (error) throw new Error("تعذّر تحميل الخزنة.");
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const entry = asRecord(row);
      return {
        slotKey: text(entry.slot_key),
        label: text(entry.label),
        description: text(entry.description) || null,
        allowedActions: strings(entry.allowed_actions),
        maxUses: Number(entry.max_uses ?? 0),
        usesCount: Number(entry.uses_count ?? 0),
        createdAt: text(entry.created_at),
        updatedAt: text(entry.updated_at),
        lastUsedAt: text(entry.last_used_at) || null,
        hasValue: entry.has_value === true,
      };
    });
  },

  async listGrants(): Promise<VaultGrant[]> {
    const { data, error } = await supabase.rpc("suly_vault_list_grants_self");
    if (error) throw new Error("تعذّر تحميل سجل الأذونات.");
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const grant = asRecord(row);
      const status = text(grant.effective_status);
      return {
        grantId: text(grant.grant_id),
        slotKey: text(grant.slot_key),
        label: text(grant.label),
        actionKey: text(grant.action_key),
        scope: text(grant.scope) === "once" ? "once" : "always",
        usesCount: Number(grant.uses_count ?? 0),
        usesLimit: Number(grant.uses_limit ?? 0),
        status: status === "active" || status === "consumed" || status === "revoked" || status === "expired"
          ? status
          : "expired",
        grantedVia: text(grant.granted_via) === "approval" ? "approval" : "adoption",
        createdAt: text(grant.created_at),
        expiresAt: text(grant.expires_at) || null,
        lastUsedAt: text(grant.last_used_at) || null,
        revokedAt: text(grant.revoked_at) || null,
      };
    });
  },

  async listRequests(): Promise<VaultPermissionRequest[]> {
    const { data, error } = await supabase.rpc("suly_vault_list_permission_requests_self");
    if (error) throw new Error("تعذّر تحميل سجل الطلبات.");
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const request = asRecord(row);
      return {
        requestId: text(request.request_id),
        slotKey: text(request.slot_key),
        label: text(request.label),
        actionKey: text(request.action_key),
        reason: text(request.reason) || null,
        decision: text(request.decision) || null,
        state: text(request.request_state),
        createdAt: text(request.created_at),
        answeredAt: text(request.answered_at) || null,
        expiresAt: text(request.expires_at),
      };
    });
  },

  /** Creates a capture link and returns the URL to open. The token is never stored here. */
  async createCaptureLink(input: {
    slotKey: string;
    label: string;
    allowedActions: string[];
    maxUses: number;
    description?: string | null;
  }): Promise<VaultLink> {
    const { data, error } = await supabase.rpc("suly_vault_issue_link", {
      p_slot_key: input.slotKey,
      p_label: input.label,
      p_allowed_actions: input.allowedActions,
      p_description: input.description ?? null,
      p_max_uses: input.maxUses,
      p_ttl_minutes: 30,
    });
    if (error) throw new Error("تعذّر إنشاء رابط الإضافة.");
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    const token = text(row.link_token);
    if (!token) throw new Error("تعذّر إنشاء رابط الإضافة.");
    return { url: buildCaptureLink(token), expiresAt: text(row.link_expires_at) };
  },

  async previewLink(token: string): Promise<VaultLinkPreview | null> {
    const { data, error } = await supabase.rpc("suly_vault_preview_link", { p_token: token });
    if (error) return null;
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    if (!row.slot_key) return null;
    const state = text(row.link_state);
    return {
      slotKey: text(row.slot_key),
      label: text(row.label),
      description: text(row.description) || null,
      allowedActions: strings(row.allowed_actions),
      maxUses: Number(row.max_uses ?? 0),
      expiresAt: text(row.expires_at),
      state: state === "open" || state === "used" || state === "revoked" ? state : "expired",
    };
  },

  /** Sends the value straight to the vault. Nothing is kept in app state after this resolves. */
  async redeemLink(token: string, value: string): Promise<{ slotKey: string; label: string }> {
    const { data, error } = await supabase.rpc("suly_vault_redeem", { p_token: token, p_value: value });
    if (error) throw new Error("الرابط غير صالح أو انتهت صلاحيته أو استُخدم من قبل.");
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    if (!row.slot_key) throw new Error("لم يتم حفظ السر.");
    return { slotKey: text(row.slot_key), label: text(row.label) };
  },

  async deleteEntry(slotKey: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("suly_vault_delete_self", { p_slot_key: slotKey });
    if (error) throw new Error("تعذّر حذف السر.");
    return data === true;
  },

  async revokeGrant(grantId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("suly_vault_revoke_grant", { p_grant_id: grantId });
    if (error) throw new Error("تعذّر إلغاء الإذن.");
    return data === true;
  },

  async previewPermission(token: string): Promise<VaultPermissionPreview | null> {
    const { data, error } = await supabase.rpc("suly_vault_preview_permission", { p_token: token });
    if (error) return null;
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    if (!row.slot_key) return null;
    return {
      slotKey: text(row.slot_key),
      label: text(row.label),
      actionKey: text(row.action_key),
      reason: text(row.reason) || null,
      expiresAt: text(row.expires_at),
      state: text(row.request_state),
      usesCount: Number(row.uses_count ?? 0),
      maxUses: Number(row.max_uses ?? 0),
    };
  },

  async answerPermission(
    token: string,
    decision: "once" | "always" | "denied",
  ): Promise<{ scope: string | null; usesLimit: number | null; expiresAt: string | null }> {
    const { data, error } = await supabase.rpc("suly_vault_answer_permission", {
      p_token: token,
      p_decision: decision,
    });
    if (error) throw new Error("الرابط غير صالح أو انتهت صلاحيته أو تم الرد عليه من قبل.");
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    return {
      scope: text(row.scope) || null,
      usesLimit: row.uses_limit === null || row.uses_limit === undefined ? null : Number(row.uses_limit),
      expiresAt: text(row.expires_at) || null,
    };
  },

  /**
   * Issues a deposit credential for an outside party and returns the one-time link it travels on.
   * The key itself never comes back here: it is written to the vault and leaves only through the
   * link, so it is never in the app, a chat, or a log.
   */
  async createDepositParty(label: string, maxDeposits: number): Promise<VaultDepositParty> {
    const { data, error } = await supabase.rpc("suly_vault_issue_deposit_party", {
      p_label: label,
      p_max_deposits: maxDeposits,
    });
    if (error) throw new Error("تعذّر إنشاء مفتاح الإيداع.");
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    const token = text(row.handoff_token);
    if (!token) throw new Error("تعذّر إنشاء رابط تسليم المفتاح.");
    return {
      partyId: text(row.party_id),
      url: buildHandoffLink(token),
      expiresAt: text(row.handoff_expires_at),
      maxDeposits: Number(row.max_deposits ?? 0),
    };
  },

  async listDeposits(): Promise<VaultDeposit[]> {
    const { data, error } = await supabase.rpc("suly_vault_list_deposits_self");
    if (error) throw new Error("تعذّر تحميل الإيداعات.");
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const deposit = asRecord(row);
      const state = text(deposit.state);
      return {
        depositId: text(deposit.deposit_id),
        partyLabel: text(deposit.party_label),
        service: text(deposit.service),
        account: text(deposit.account),
        note: text(deposit.note) || null,
        valueLength: Number(deposit.value_length ?? 0),
        createdAt: text(deposit.created_at),
        state: state === "adopted" || state === "discarded" ? state : "pending",
      };
    });
  },

  /** Adopting is what makes a deposit usable: the owner picks the slot and the actions it may serve. */
  async adoptDeposit(input: {
    depositId: string;
    slotKey: string;
    allowedActions: string[];
    maxUses: number;
  }): Promise<string> {
    const { data, error } = await supabase.rpc("suly_vault_adopt_deposit", {
      p_deposit_id: input.depositId,
      p_slot_key: input.slotKey,
      p_allowed_actions: input.allowedActions,
      p_max_uses: input.maxUses,
    });
    if (error) {
      const message = String(error.message ?? "");
      if (message.includes("slot_key_taken")) throw new Error("هذا الاسم مستخدم بالفعل في خزنتك.");
      if (message.includes("deposit_already_handled")) throw new Error("تم التعامل مع هذا الإيداع بالفعل.");
      throw new Error("تعذّر قبول الإيداع.");
    }
    return text(data);
  },

  async discardDeposit(depositId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("suly_vault_discard_deposit", { p_deposit_id: depositId });
    if (error) throw new Error("تعذّر حذف الإيداع.");
    return data === true;
  },

  async listDepositParties(): Promise<VaultDepositPartyRow[]> {
    const { data, error } = await supabase.rpc("suly_vault_list_deposit_parties_self");
    if (error) throw new Error("تعذّر تحميل الجهات.");
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const party = asRecord(row);
      return {
        partyId: text(party.party_id),
        label: text(party.label),
        createdAt: text(party.created_at),
        depositCount: Number(party.deposit_count ?? 0),
        maxDeposits: Number(party.max_deposits ?? 0),
        revokedAt: text(party.revoked_at) || null,
      };
    });
  },

  /** Revoking stops a party depositing at once. The key it holds is dead from that moment. */
  async revokeDepositParty(partyId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("suly_vault_revoke_deposit_party", { p_party_id: partyId });
    if (error) throw new Error("تعذّر إلغاء مفتاح الإيداع.");
    return data === true;
  },

  /** Anyone holding the hand-off link can preview it; no session needed. */
  async previewHandoff(token: string): Promise<VaultHandoffPreview> {
    const { data, error } = await supabase.rpc("suly_vault_preview_handoff", { p_token: token });
    if (error) return { label: null, expiresAt: null, state: "invalid" };
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    const state = text(row.state);
    return {
      label: text(row.label) || null,
      expiresAt: text(row.expires_at) || null,
      state: state === "open" || state === "opened" || state === "expired" ? state : "invalid",
    };
  },

  /** Opens the hand-off once and returns the value. It cannot be opened again. */
  async openHandoff(token: string): Promise<{ label: string; value: string }> {
    const { data, error } = await supabase.rpc("suly_vault_open_handoff", { p_token: token });
    if (error) {
      const message = String(error.message ?? "");
      if (message.includes("handoff_already_opened")) throw new Error("هذا الرابط استُخدم من قبل ولا يفتح مرة أخرى.");
      if (message.includes("handoff_expired")) throw new Error("انتهت صلاحية هذا الرابط. اطلب رابطًا جديدًا.");
      throw new Error("الرابط غير صالح.");
    }
    const row = asRecord(Array.isArray(data) ? data[0] : data);
    const value = text(row.secret_value);
    if (!value) throw new Error("تعذّر قراءة القيمة.");
    return { label: text(row.label), value };
  },
};
