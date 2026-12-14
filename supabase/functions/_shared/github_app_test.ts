// The app credential: a PEM that WebCrypto will actually import, and the wrapper that gets it there.
//
// GitHub hands back a PKCS#1 RSA key ("BEGIN RSA PRIVATE KEY"). WebCrypto imports PKCS#8 only, so the
// first version of this threw a DataError on every app-level call, which is how a disconnect could
// revoke the user token and then fail before deleting the installation. These tests hold that line.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { APP_PERMISSIONS, appJwt, pemToPkcs8, readAppPermissions, setAppPermissions } from "./github_app.ts";

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function pem(label: string, body: Uint8Array): string {
  const encoded = base64(body);
  const lines = encoded.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

Deno.test("a PKCS#1 key is wrapped in a PKCS#8 envelope instead of being passed to WebCrypto raw", () => {
  // 300 bytes forces the long DER length form on both the OCTET STRING and the outer SEQUENCE.
  const body = new Uint8Array(300);
  for (let index = 0; index < body.length; index += 1) body[index] = index % 251;
  const wrapped = new Uint8Array(pemToPkcs8(pem("RSA PRIVATE KEY", body)));

  assertEquals(wrapped[0], 0x30, "the envelope is a SEQUENCE");
  assertEquals(wrapped[1], 0x82, "a 300-byte body needs the long length form");
  assertEquals(wrapped[2], (300 + 22) >> 8, "the outer length counts the body and its own headers");
  assertEquals([...wrapped.slice(4, 7)], [0x02, 0x01, 0x00], "version 0 comes first");
  assertEquals([...wrapped.slice(7, 9)], [0x30, 0x0d], "then the rsaEncryption algorithm identifier");
  // 4 bytes of SEQUENCE header, 3 of version, 15 of algorithm identifier: the OCTET STRING is next.
  assertEquals(wrapped[22], 0x04, "then the private key as an OCTET STRING");
  assertEquals([...wrapped.slice(23, 26)], [0x82, 0x01, 0x2c], "and its length is the key body, 300 bytes");
  assertEquals([...wrapped.slice(wrapped.length - body.length)], [...body], "the key body is untouched");
});

Deno.test("a key that already arrives as PKCS#8 is passed through byte for byte", () => {
  const body = new Uint8Array([0x30, 0x0a, 0x02, 0x01, 0x00, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);
  const passthrough = new Uint8Array(pemToPkcs8(pem("PRIVATE KEY", body)));
  assertEquals([...passthrough], [...body]);
});

Deno.test("a real generated key signs a usable app JWT", async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const jwt = await appJwt("6197399", pem("PRIVATE KEY", pkcs8), 1_800_000_000);

  const [header, payload, signature] = jwt.split(".");
  assertEquals(JSON.parse(atob(header.replace(/-/g, "+").replace(/_/g, "/"))), { alg: "RS256", typ: "JWT" });
  const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
  assertEquals(claims.iss, "6197399", "the issuer is the app id GitHub expects");
  assert(claims.exp > claims.iat, "a JWT that expires before it was issued is refused by GitHub");
  assert(signature.length > 100, "the signature is real, not empty");

  const signed = new TextEncoder().encode(`${header}.${payload}`);
  const raw = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  assertEquals(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pair.publicKey, raw, signed), true);
});


async function testConfig(): Promise<{ configured: true; appId: string; slug: string; clientId: string; clientSecret: string; privateKey: string; webhookSecret: null }> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  return {
    configured: true,
    appId: "6197399",
    slug: "solina-assistant",
    clientId: "client",
    clientSecret: "secret",
    privateKey: pem("PRIVATE KEY", pkcs8),
    webhookSecret: null,
  };
}

Deno.test("the app's own permissions are read from the registration, not from our manifest file", async () => {
  // The distinction the whole repair turns on: this answer comes from GitHub, so a manifest we never
  // applied cannot be mistaken for a grant that exists.
  const realFetch = globalThis.fetch;
  let seenAuth = "";
  (globalThis as unknown as { fetch: typeof fetch }).fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    seenAuth = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "");
    assertEquals(String(input), "https://api.github.com/app");
    assertEquals(init?.method ?? "GET", "GET");
    return Promise.resolve(new Response(JSON.stringify({
      id: 6197399,
      slug: "solina-assistant",
      name: "سولينا",
      permissions: { contents: "write", metadata: "read" },
      events: [],
    }), { status: 200, headers: { "content-type": "application/json" } }));
  }) as typeof fetch;
  try {
    const app = await readAppPermissions(await testConfig());
    assert(app, "a 200 from /app is an answer");
    assertEquals(app.declared, { contents: "write", metadata: "read" });
    assertEquals(app.id, "6197399");
    assert(seenAuth.startsWith("Bearer "), "the call is signed as the app, with its own JWT");
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = realFetch;
  }
});

Deno.test("an app that declares nothing reads as nothing, and is not papered over", async () => {
  const realFetch = globalThis.fetch;
  (globalThis as unknown as { fetch: typeof fetch }).fetch = (() =>
    Promise.resolve(new Response(JSON.stringify({ id: 6197399, slug: "solina-assistant", name: "سولينا", permissions: {}, events: [] }), { status: 200 }))) as typeof fetch;
  try {
    const app = await readAppPermissions(await testConfig());
    assert(app);
    assertEquals(app.declared, {}, "no declared permission is the empty set, not our manifest's set");
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = realFetch;
  }
});

Deno.test("the repair PATCHes exactly our declared set, then reports what the registration holds", async () => {
  const realFetch = globalThis.fetch;
  const calls: { method: string; body: string }[] = [];
  (globalThis as unknown as { fetch: typeof fetch }).fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", body: String(init?.body ?? "") });
    const patched = calls[0]?.method === "PATCH";
    return Promise.resolve(new Response(JSON.stringify({
      id: 6197399,
      slug: "solina-assistant",
      name: "سولينا",
      permissions: patched ? APP_PERMISSIONS : {},
      events: [],
    }), { status: 200 }));
  }) as typeof fetch;
  try {
    const app = await setAppPermissions(await testConfig());
    assert(app);
    assertEquals(calls.length, 2, "one PATCH, then a read of the result");
    assertEquals(calls[0].method, "PATCH");
    assertEquals(JSON.parse(calls[0].body), { permissions: APP_PERMISSIONS });
    assertEquals(app.declared, APP_PERMISSIONS, "the answer is what GitHub holds after the patch");
  } finally {
    (globalThis as unknown as { fetch: typeof fetch }).fetch = realFetch;
  }
});
