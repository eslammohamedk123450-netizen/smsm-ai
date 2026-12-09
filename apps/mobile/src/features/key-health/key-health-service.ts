import { supabase } from "../../lib/supabase/client";

/**
 * The key-health screen's only data path.
 *
 * Everything here is metadata: which list a key is on, when it was last checked,
 * what the provider answered and why it is stopped. There is no RPC that returns
 * a stored value, so this screen cannot leak one even if it tried.
 */

export type KeyHealthStatus = "working" | "stopped" | "unwatchable" | "unchecked";

export type KeyHealthRow = {
  slotKey: string;
  service: string;
  accountLabel: string;
  status: KeyHealthStatus;
  lastCheckedAt: string | null;
  lastResult: string | null;
  lastNote: string | null;
  stoppedReason: string | null;
  stoppedSince: string | null;
  lastRecoveredAt: string | null;
  nextCheckAt: string | null;
  checksCount: number;
};

export type KeyHealthNotice = {
  recoveredSlots: string[];
  createdAt: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function status(value: unknown): KeyHealthStatus {
  const raw = text(value);
  if (raw === "working" || raw === "stopped" || raw === "unwatchable" || raw === "unchecked") return raw;
  return "unchecked";
}

export const keyHealthService = {
  async lists(): Promise<KeyHealthRow[]> {
    const { data, error } = await supabase.rpc("suly_key_health_lists");
    if (error) throw new Error("تعذّر تحميل قائمة المفاتيح.");
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const item = asRecord(row);
      return {
        slotKey: text(item.slot_key),
        service: text(item.service),
        accountLabel: text(item.account_label),
        status: status(item.status),
        lastCheckedAt: text(item.last_checked_at) || null,
        lastResult: text(item.last_result) || null,
        lastNote: text(item.last_note) || null,
        stoppedReason: text(item.stopped_reason) || null,
        stoppedSince: text(item.stopped_since) || null,
        lastRecoveredAt: text(item.last_recovered_at) || null,
        nextCheckAt: text(item.next_check_at) || null,
        checksCount: number(item.checks_count),
      };
    });
  },

  async notices(): Promise<KeyHealthNotice[]> {
    const { data, error } = await supabase.rpc("suly_key_health_pending_notices");
    if (error) return [];
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const item = asRecord(row);
      const slots = Array.isArray(item.recovered_slots)
        ? (item.recovered_slots as unknown[]).filter((slot): slot is string => typeof slot === "string")
        : [];
      return { recoveredSlots: slots, createdAt: text(item.created_at) };
    });
  },

  /** Make my own keys due now and run one sweep. Returns how many were queued. */
  async checkNow(): Promise<number> {
    const { data, error } = await supabase.rpc("suly_key_health_check_now");
    if (error) throw new Error("تعذّر بدء الفحص.");
    return number(data);
  },
};

/** "من ٤ دقايق" style, short and honest about what we know. */
export function describeWhen(value: string | null, now = Date.now()): string {
  if (!value) return "لسه ما اتفحصش";
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return "لسه ما اتفحصش";
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 1) return "دلوقتي";
  if (minutes < 60) return `من ${minutes} دقيقة`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `من ${hours} ساعة`;
  const days = Math.round(hours / 24);
  return `من ${days} يوم`;
}

export const KEY_HEALTH_LABEL: Record<KeyHealthStatus, string> = {
  working: "شغال",
  stopped: "واقف",
  unwatchable: "مش بيتفحص مجانًا",
  unchecked: "مستني فحص",
};
