// Our own GitHub connection, with no vendor in the middle.
//
// A GitHub App that belongs to the person, installed on the repositories he ticks, authorized by
// him, and used by the GitHub skills with the token we store. Everything secret about the app lives
// in Supabase Vault (see the 20261213140000 migration); this module only ever holds values in
// memory for the length of one request.
//
// Two rules the code keeps:
//   * a code that comes back is exchanged server-side with the client secret, and the state that
//     came with it must be one we minted - the callback never trusts a bare `code`;
//   * a disconnect revokes at GitHub first and only then marks the row revoked, so a row that says
//     revoked cannot describe access that is still live.

export const GITHUB_API = "https://api.github.com";
export const GITHUB_OAUTH_TOKEN_URL = "https://github.com/login/oauth/access_token";
export const SITE = "https://solina.suly.cloud";
export const CONNECT_CALLBACK_URL = `${SITE}/connect/github/callback/`;
export const APP_READY_URL = `${SITE}/connect/github/app-ready/`;

/** The permissions the app asks for, and nothing beside them. Metadata read is implicit for every
 *  GitHub App and is not a settable key, so it is not listed. */
export const APP_PERMISSIONS: Record<string, "read" | "write"> = {
  contents: "write",
  issues: "write",
  pull_requests: "write",
  actions: "read",
};

export interface GithubAppConfig {
  configured: boolean;
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string | null;
}

type RpcClient = { rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** The app registration, secrets included, for the length of one server call. */
export async function readGithubApp(service: RpcClient): Promise<GithubAppConfig | null> {
  const { data, error } = await service.rpc("suly_github_app_config");
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  if (record.configured !== true) return null;
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const config: GithubAppConfig = {
    configured: true,
    appId: text(record.app_id),
    slug: text(record.slug),
    clientId: text(record.client_id),
    clientSecret: text(record.client_secret),
    privateKey: typeof record.private_key === "string" ? record.private_key : "",
    webhookSecret: typeof record.webhook_secret === "string" && record.webhook_secret.trim() ? record.webhook_secret.trim() : null,
  };
  if (!config.appId || !config.clientId || !config.clientSecret || !config.privateKey) return null;
  return config;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** DER length: one byte below 128, otherwise 0x80|n then n big-endian bytes. */
function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return [0x80 | bytes.length, ...bytes];
}

/**
 * GitHub hands back a PKCS#1 RSA private key ("BEGIN RSA PRIVATE KEY"), and WebCrypto only imports
 * PKCS#8. This wraps the PKCS#1 body in the PKCS#8 envelope rather than converting the key itself:
 *
 *   SEQUENCE { INTEGER 0, SEQUENCE { OID rsaEncryption, NULL }, OCTET STRING <pkcs1> }
 *
 * A key that already arrives as PKCS#8 is passed through untouched.
 */
export function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const raw = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) raw[index] = binary.charCodeAt(index);
  if (pem.includes("BEGIN PRIVATE KEY")) return raw.buffer;

  const algorithmIdentifier = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const version = [0x02, 0x01, 0x00];
  const octetHeader = [0x04, ...derLength(raw.length)];
  const bodyLength = version.length + algorithmIdentifier.length + octetHeader.length + raw.length;
  const wrapped = new Uint8Array(new ArrayBuffer(1 + derLength(bodyLength).length + bodyLength));
  let offset = 0;
  wrapped[offset++] = 0x30;
  for (const byte of derLength(bodyLength)) wrapped[offset++] = byte;
  for (const byte of version) wrapped[offset++] = byte;
  for (const byte of algorithmIdentifier) wrapped[offset++] = byte;
  for (const byte of octetHeader) wrapped[offset++] = byte;
  wrapped.set(raw, offset);
  return wrapped.buffer;
}

/** A ten-minute app JWT (RS256), the credential GitHub accepts for app-level calls. */
export async function appJwt(appId: string, privateKeyPem: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = base64Url(new TextEncoder().encode(JSON.stringify({
    iat: nowSeconds - 60,
    exp: nowSeconds + 540,
    iss: appId,
  })));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
}

export interface GithubUserToken {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string;
}

/** Trades the code GitHub sent to our callback for the person's user token. Server-side only. */
export async function exchangeCodeForToken(config: GithubAppConfig, code: string): Promise<GithubUserToken | null> {
  const response = await fetch(GITHUB_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: CONNECT_CALLBACK_URL,
    }),
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.access_token !== "string" || !body.access_token.trim()) return null;
  const expiresIn = Number(body.expires_in);
  return {
    accessToken: body.access_token.trim(),
    refreshToken: typeof body.refresh_token === "string" && body.refresh_token.trim() ? body.refresh_token.trim() : null,
    expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
    scope: typeof body.scope === "string" ? body.scope : "",
  };
}

export interface GithubConnectionState {
  connected: boolean;
  login: string | null;
}

/**
 * Whether this person has our app connected, read from our own store.
 *
 * `null` means the read failed, which is not the same as "not connected": a broken call must not
 * become a sentence about the person's own account, and must never produce a connect link for an
 * app he has already installed.
 */
export async function readGithubConnectionState(service: RpcClient, userId: string): Promise<GithubConnectionState | null> {
  if (!userId.trim()) return null;
  try {
    const { data, error } = await service.rpc("suly_github_connection_status", { p_user_id: userId });
    if (error) return null;
    const row = (Array.isArray(data) ? data[0] : data) as { connected?: boolean; login?: string | null } | null;
    return {
      connected: row?.connected === true,
      login: typeof row?.login === "string" && row.login.trim() ? row.login.trim() : null,
    };
  } catch {
    return null;
  }
}

export interface GithubIdentity {
  id: string;
  login: string;
}

/** Who the token belongs to, read from GitHub rather than taken from anything the browser sent. */
export async function readGithubIdentity(accessToken: string): Promise<GithubIdentity | null> {
  const response = await fetch(`${GITHUB_API}/user`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${accessToken}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return null;
  const id = body.id === undefined || body.id === null ? "" : String(body.id);
  const login = typeof body.login === "string" ? body.login.trim() : "";
  if (!id || !login) return null;
  return { id, login };
}

/** The installation this person's token can act through, when GitHub did not hand us the id. */
export async function readInstallationId(accessToken: string): Promise<string | null> {
  const response = await fetch(`${GITHUB_API}/user/installations?per_page=10`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${accessToken}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  const installations = body && Array.isArray(body.installations) ? body.installations : [];
  const first = installations[0] as Record<string, unknown> | undefined;
  const id = first?.id;
  return id === undefined || id === null ? null : String(id);
}

/** Revokes the user token at GitHub. Basic auth with the app's own client id and secret. */
export async function revokeUserToken(config: GithubAppConfig, accessToken: string): Promise<boolean> {
  const credentials = btoa(`${config.clientId}:${config.clientSecret}`);
  const response = await fetch(`${GITHUB_API}/applications/${encodeURIComponent(config.clientId)}/token`, {
    method: "DELETE",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Basic ${credentials}`,
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
    },
    body: JSON.stringify({ access_token: accessToken }),
  });
  // 204 is done, 404 is "not a token of mine any more", 401 is "this token is already dead":
  // all three mean the access this token carried is gone, which is what a disconnect promises.
  return response.status === 204 || response.status === 404 || response.status === 401;
}

/** Removes the app's installation, which is what actually ends the repository access. */
export async function deleteInstallation(config: GithubAppConfig, installationId: string): Promise<boolean> {
  const jwt = await appJwt(config.appId, config.privateKey);
  const response = await fetch(`${GITHUB_API}/app/installations/${encodeURIComponent(installationId)}`, {
    method: "DELETE",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${jwt}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  return response.status === 204 || response.status === 404;
}

export interface InstallationToken {
  token: string;
  expiresAt: string | null;
}

/**
 * An installation token: the app acting as itself on the repositories the person ticked.
 *
 * This is the credential that answers "what can you actually reach", because it carries exactly the
 * installation's own reach - not the user's, and not ours. Minted per call and never stored: it
 * expires within the hour and a stored copy would be a second, silent way in.
 */
export async function createInstallationToken(config: GithubAppConfig, installationId: string): Promise<InstallationToken | null> {
  const id = installationId.trim();
  if (!id || !/^[0-9]+$/.test(id)) return null;
  const jwt = await appJwt(config.appId, config.privateKey);
  const response = await fetch(`${GITHUB_API}/app/installations/${encodeURIComponent(id)}/access_tokens`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${jwt}`,
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
    body: "{}",
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  const token = body && typeof body.token === "string" ? body.token.trim() : "";
  if (!token) return null;
  return { token, expiresAt: body && typeof body.expires_at === "string" ? body.expires_at : null };
}

export interface InstallationRepository {
  fullName: string;
  private: boolean;
  /** The installation's own permission on this repository, as GitHub reports it. */
  permissions: { admin: boolean; maintain: boolean; push: boolean; triage: boolean; pull: boolean };
}

export interface InstallationScope {
  /** "all" or "selected": whether the installation was given every repo or a picked list. */
  selection: string | null;
  repositories: InstallationRepository[];
}

/**
 * The repositories this installation can actually reach, read with the installation's own token.
 *
 * The person asks «إيه اللي عندك صلاحية عليه» and the honest answer is this list, from GitHub. A
 * zero-length list is not a broken connection: it means the app is installed but no repository was
 * ticked, and the caller says exactly that.
 */
export async function listInstallationRepositories(config: GithubAppConfig, installationId: string): Promise<InstallationScope | null> {
  const installation = await createInstallationToken(config, installationId);
  if (!installation) return null;
  const repositories: InstallationRepository[] = [];
  let selection: string | null = null;
  for (let page = 1; page <= 5; page += 1) {
    const response = await fetch(`${GITHUB_API}/installation/repositories?per_page=100&page=${page}`, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${installation.token}`,
        "x-github-api-version": "2022-11-28",
      },
    });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return null;
    if (selection === null && typeof body.repository_selection === "string") selection = body.repository_selection;
    const pageRows = Array.isArray(body.repositories) ? body.repositories : [];
    for (const entry of pageRows) {
      const repo = entry as Record<string, unknown>;
      const permissions = (repo.permissions ?? {}) as Record<string, unknown>;
      const fullName = typeof repo.full_name === "string" ? repo.full_name.trim() : "";
      if (!fullName) continue;
      repositories.push({
        fullName,
        private: repo.private === true,
        permissions: {
          admin: permissions.admin === true,
          maintain: permissions.maintain === true,
          push: permissions.push === true,
          triage: permissions.triage === true,
          pull: permissions.pull === true,
        },
      });
    }
    if (pageRows.length < 100) break;
  }
  return { selection, repositories };
}

export interface AppPermissions {
  /** What the registered app declares right now, keyed by GitHub's permission name. */
  declared: Record<string, string>;
  events: string[];
  name: string;
  slug: string;
  id: string;
}

/**
 * What the app registration itself declares, read as the app with its own JWT.
 *
 * This is the fact a manifest cannot supply: the file we keep is a request, the registration is the
 * grant every installation is built from. An installation cannot hold a permission the app does not
 * declare, so "the installation has nothing" and "the app declares nothing" look identical from the
 * outside - this call is what tells them apart. It needs no user session and no second factor.
 */
export async function readAppPermissions(config: GithubAppConfig): Promise<AppPermissions | null> {
  const token = await appJwt(config.appId, config.privateKey);
  const response = await fetch(`${GITHUB_API}/app`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return null;
  const permissions = body.permissions && typeof body.permissions === "object"
    ? body.permissions as Record<string, unknown>
    : {};
  const declared: Record<string, string> = {};
  for (const [key, value] of Object.entries(permissions)) {
    if (typeof value === "string") declared[key] = value;
  }
  return {
    declared,
    events: Array.isArray(body.events) ? body.events.filter((event): event is string => typeof event === "string") : [],
    name: typeof body.name === "string" ? body.name : "",
    slug: typeof body.slug === "string" ? body.slug : "",
    id: body.id === undefined || body.id === null ? "" : String(body.id),
  };
}

/**
 * The installation as GitHub holds it, signed as the app.
 *
 * This is the read that separates "the app was widened and nobody accepted" from "the installation
 * is fine and our token is scoped wrong": the app's declaration and the installation's own record
 * can disagree, and only the second one explains a repository that comes back with pull:false.
 */
export async function readAppInstallation(config: GithubAppConfig, installationId: string): Promise<Record<string, unknown> | null> {
  const token = await appJwt(config.appId, config.privateKey);
  const response = await fetch(`${GITHUB_API}/app/installations/${encodeURIComponent(installationId)}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  return body ?? null;
}

/**
 * Set the app registration's permissions to what we declare, as the app.
 *
 * PATCH /app changes the request, not the grant: every existing installation keeps its old set until
 * its owner approves the update, so this never widens access on its own. It is the repair for an app
 * that was registered before APP_PERMISSIONS existed, where a re-install would grant nothing again.
 */
export async function setAppPermissions(config: GithubAppConfig, permissions: Record<string, "read" | "write"> = APP_PERMISSIONS): Promise<AppPermissions | null> {
  const token = await appJwt(config.appId, config.privateKey);
  const response = await fetch(`${GITHUB_API}/app`, {
    method: "PATCH",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
    },
    body: JSON.stringify({ permissions }),
  });
  if (!response.ok) return null;
  return await readAppPermissions(config);
}


/** The manifest the setup page POSTs to GitHub. Every field here is one we chose deliberately. */
export function appManifest(): Record<string, unknown> {
  return {
    name: "سولينا",
    url: `${SITE}/`,
    description: "سولينا — ربط حساب GitHub",
    redirect_url: APP_READY_URL,
    callback_urls: [CONNECT_CALLBACK_URL],
    setup_url: CONNECT_CALLBACK_URL,
    public: false,
    request_oauth_on_install: true,
    default_permissions: APP_PERMISSIONS,
    default_events: [],
  };
}

export interface ManifestConversion {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string | null;
}

/** The one-hour exchange that turns the manifest code into the app's real credentials. */
export async function convertManifest(code: string): Promise<ManifestConversion | null> {
  const response = await fetch(`${GITHUB_API}/app-manifests/${encodeURIComponent(code)}/conversions`, {
    method: "POST",
    headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return null;
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const appId = body.id === undefined || body.id === null ? "" : String(body.id);
  const clientId = text(body.client_id);
  const clientSecret = text(body.client_secret);
  const privateKey = typeof body.pem === "string" ? body.pem : "";
  if (!appId || !clientId || !clientSecret || !privateKey) return null;
  return {
    appId,
    slug: text(body.slug),
    clientId,
    clientSecret,
    privateKey,
    webhookSecret: text(body.webhook_secret) || null,
  };
}
