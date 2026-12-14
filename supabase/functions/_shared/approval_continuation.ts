/** Fixed namespace for approval continuations. Changing it changes every derived id, so never do. */
const APPROVAL_CONTINUATION_NAMESPACE = "6f1a3d2c-8b47-5e69-9c05-2d7b4e8f1a30";

function uuidBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "");
  const out = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

/**
 * The claim id for an approved continuation: RFC 4122 version 5 over the approval's own id.
 *
 * Deterministic on purpose. The same card pressed twice must map to the same claim, so the second
 * press finds a request that is running or completed and replays it instead of writing a second
 * time; a different card maps to a different claim. Derived rather than random so the guarantee
 * survives a retry, another instance, or a cold container.
 */
export async function approvalContinuationId(approvalRequestId: string): Promise<string> {
  const namespace = uuidBytes(APPROVAL_CONTINUATION_NAMESPACE);
  const name = new TextEncoder().encode(`connector-approval:${approvalRequestId.toLowerCase()}`);
  const input = new Uint8Array(namespace.length + name.length);
  input.set(namespace, 0);
  input.set(name, namespace.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", input)).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
