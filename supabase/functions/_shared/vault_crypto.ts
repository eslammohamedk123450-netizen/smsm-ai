// The value in the vault, encrypted before it is stored.
//
// Why: `service_role` holds SELECT on `vault.decrypted_secrets` and cannot be stripped of it
// (the tables are owned by supabase_admin; the REVOKE is a no-op, see migration
// 20261214200000). So the honest fix is to make a bulk read useless: what sits in the vault is
// ciphertext, and the key that opens it lives only in this function's environment.
//
// Shape: `v1.<iv base64>.<ciphertext base64>`, AES-GCM 256, 12-byte random IV per write, and the
// associated data binds the blob to one entry (`<user id>:<slot key>`) so a blob cannot be moved
// from one row to another and still decrypt.
//
// Two keys, never more: `VAULT_ENC_KEY` is current, `VAULT_ENC_KEY_PREV` exists only while a
// rotation is in progress. A rotation re-encrypts every row and retires the old key after a full
// read-back, so no row is ever written under a key that is about to disappear.

const CURRENT_ENV = "VAULT_ENC_KEY";
const PREVIOUS_ENV = "VAULT_ENC_KEY_PREV";

/** The envelope's version tag. A future format gets `v2.` and its own decrypt branch. */
export const CIPHERTEXT_PREFIX = "v1.";
const IV_BYTES = 12;

export type VaultKeys = {
  current: CryptoKey;
  previous: CryptoKey | null;
};

export type VaultCryptoErrorCode =
  | "vault_key_missing"
  | "vault_key_invalid"
  | "vault_secret_unreadable";

export class VaultCryptoError extends Error {
  readonly code: VaultCryptoErrorCode;

  constructor(code: VaultCryptoErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "VaultCryptoError";
    this.code = code;
  }
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.trim());
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** A 32-byte key, base64. Anything else is a configuration error, not a runtime one. */
async function importKey(raw: string | undefined, name: string): Promise<CryptoKey> {
  const value = (raw ?? "").trim();
  if (!value) throw new VaultCryptoError("vault_key_missing", name);
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = base64ToBytes(value);
  } catch {
    throw new VaultCryptoError("vault_key_invalid", name);
  }
  if (bytes.length !== 32) throw new VaultCryptoError("vault_key_invalid", `${name}: expected 32 bytes, got ${bytes.length}`);
  return await crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function loadVaultKeys(env: { get: (key: string) => string | undefined } = Deno.env): Promise<VaultKeys> {
  const current = await importKey(env.get(CURRENT_ENV), CURRENT_ENV);
  const previousRaw = (env.get(PREVIOUS_ENV) ?? "").trim();
  const previous = previousRaw ? await importKey(previousRaw, PREVIOUS_ENV) : null;
  return { current, previous };
}

/** True when a stored value is one of ours. Legacy rows are plaintext and answer false. */
export function isCiphertext(value: string): boolean {
  return typeof value === "string" && value.startsWith(CIPHERTEXT_PREFIX);
}

/** Encrypts one value for one entry. `aad` is `<user id>:<slot key>`. */
export async function encryptSecret(plaintext: string, aad: string, keys: VaultKeys): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(IV_BYTES)));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) },
    keys.current,
    new TextEncoder().encode(plaintext),
  );
  return `${CIPHERTEXT_PREFIX}${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

/**
 * Decrypts one value for one entry. Tries the current key, then the previous one during a rotation.
 * A failure is a typed error with no detail from the value: the caller says which way it failed and
 * moves on to the next key of the same service.
 */
export async function decryptSecret(blob: string, aad: string, keys: VaultKeys): Promise<string> {
  if (!isCiphertext(blob)) throw new VaultCryptoError("vault_secret_unreadable", "not_ciphertext");
  const rest = blob.slice(CIPHERTEXT_PREFIX.length);
  const dot = rest.indexOf(".");
  if (dot <= 0) throw new VaultCryptoError("vault_secret_unreadable", "malformed");

  let iv: Uint8Array<ArrayBuffer>;
  let body: Uint8Array<ArrayBuffer>;
  try {
    iv = base64ToBytes(rest.slice(0, dot));
    body = base64ToBytes(rest.slice(dot + 1));
  } catch {
    throw new VaultCryptoError("vault_secret_unreadable", "malformed");
  }

  for (const key of [keys.current, keys.previous]) {
    if (!key) continue;
    try {
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) },
        key,
        body,
      );
      return new TextDecoder().decode(plaintext);
    } catch {
      // Try the next key; a wrong key and a tampered blob are the same failure here.
    }
  }
  throw new VaultCryptoError("vault_secret_unreadable", "no_key_matched");
}

/** The associated data an entry's blob is bound to. One function so write and read cannot drift. */
export function vaultAad(userId: string, slotKey: string): string {
  return `${userId}:${slotKey}`;
}
