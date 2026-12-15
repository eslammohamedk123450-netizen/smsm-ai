// The properties that matter: a blob opens only with its own key and its own entry, a rotation
// never loses a row, and a failure is typed rather than a sentence with a value in it.
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  CIPHERTEXT_PREFIX,
  decryptSecret,
  encryptSecret,
  isCiphertext,
  loadVaultKeys,
  VaultCryptoError,
  vaultAad,
} from "./vault_crypto.ts";

// Two fixed keys, base64 of 32 bytes each. Test material only.
const KEY_A = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
const KEY_B = "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=";

const env = (values: Record<string, string>) => ({ get: (name: string) => values[name] });

const keysA = () => loadVaultKeys(env({ VAULT_ENC_KEY: KEY_A }));
const keysRotating = () => loadVaultKeys(env({ VAULT_ENC_KEY: KEY_B, VAULT_ENC_KEY_PREV: KEY_A }));

Deno.test("round trip returns the same bytes", async () => {
  const keys = await keysA();
  const aad = vaultAad("user-1", "speechify_api_key");
  const blob = await encryptSecret("sk-test-abcdefgh12345678", aad, keys);
  assert(isCiphertext(blob));
  assert(blob.startsWith(CIPHERTEXT_PREFIX));
  assertEquals(await decryptSecret(blob, aad, keys), "sk-test-abcdefgh12345678");
});

Deno.test("the same value encrypts differently every time", async () => {
  const keys = await keysA();
  const aad = vaultAad("user-1", "slot");
  const first = await encryptSecret("same-value", aad, keys);
  const second = await encryptSecret("same-value", aad, keys);
  assert(first !== second);
});

Deno.test("a blob cannot be moved to another entry", async () => {
  const keys = await keysA();
  const blob = await encryptSecret("value", vaultAad("user-1", "slot-a"), keys);
  await assertRejects(
    () => decryptSecret(blob, vaultAad("user-1", "slot-b"), keys),
    VaultCryptoError,
    "vault_secret_unreadable",
  );
  await assertRejects(
    () => decryptSecret(blob, vaultAad("user-2", "slot-a"), keys),
    VaultCryptoError,
    "vault_secret_unreadable",
  );
});

Deno.test("a tampered blob does not decrypt", async () => {
  const keys = await keysA();
  const aad = vaultAad("user-1", "slot");
  const blob = await encryptSecret("value", aad, keys);
  const [prefix, iv, body] = blob.split(".");
  const flipped = body.slice(0, -2) + (body.endsWith("A") ? "B" : "A");
  await assertRejects(() => decryptSecret(`${prefix}.${iv}.${flipped}`, aad, keys), VaultCryptoError);
});

Deno.test("during a rotation the previous key still opens old rows", async () => {
  const oldKeys = await keysA();
  const aad = vaultAad("user-1", "slot");
  const blob = await encryptSecret("value", aad, oldKeys);

  const rotating = await keysRotating();
  assertEquals(await decryptSecret(blob, aad, rotating), "value");

  // And after re-encrypting under the new key, the previous key is no longer needed.
  const reblob = await encryptSecret("value", aad, rotating);
  const newOnly = await loadVaultKeys(env({ VAULT_ENC_KEY: KEY_B }));
  assertEquals(await decryptSecret(reblob, aad, newOnly), "value");
});

Deno.test("a missing key is a configuration error, not a data error", async () => {
  await assertRejects(() => loadVaultKeys(env({})), VaultCryptoError, "vault_key_missing");
  await assertRejects(() => loadVaultKeys(env({ VAULT_ENC_KEY: "not-base64!!" })), VaultCryptoError);
  await assertRejects(() => loadVaultKeys(env({ VAULT_ENC_KEY: "c2hvcnQ=" })), VaultCryptoError, "vault_key_invalid");
});

Deno.test("a plaintext legacy value is not mistaken for ciphertext", async () => {
  assertEquals(isCiphertext("sk-legacy-plaintext"), false);
  const keys = await keysA();
  await assertRejects(() => decryptSecret("sk-legacy-plaintext", vaultAad("u", "s"), keys), VaultCryptoError);
});

Deno.test("the error never carries the value", async () => {
  const keys = await keysA();
  const aad = vaultAad("user-1", "slot");
  const blob = await encryptSecret("super-secret-value", aad, keys);
  try {
    await decryptSecret(blob, vaultAad("other", "slot"), keys);
  } catch (error) {
    const message = (error as Error).message;
    assertEquals(message.includes("super-secret-value"), false);
    assertEquals(message.includes(blob.slice(-8)), false);
  }
});
