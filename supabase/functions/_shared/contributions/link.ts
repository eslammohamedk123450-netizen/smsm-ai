// What a pasted link is, and what we say when it is not something we read.
//
// Only GitHub is read today: a repository, a folder inside it, or one file. Every other host is
// refused by the name of the service, because "the link is not supported" tells a person nothing
// and "we do not read Notion" tells him what to do instead.
import type { Refusal, SourceLink } from "./types.ts";

const SERVICES: Array<[RegExp, string]> = [
  [/(^|\.)gitlab\.com$/i, "GitLab"],
  [/(^|\.)bitbucket\.org$/i, "Bitbucket"],
  [/(^|\.)notion\.so$/i, "Notion"],
  [/(^|\.)notion\.site$/i, "Notion"],
  [/(^|\.)docs\.google\.com$/i, "Google Docs"],
  [/(^|\.)drive\.google\.com$/i, "Google Drive"],
  [/(^|\.)dropbox\.com$/i, "Dropbox"],
  [/(^|\.)gist\.github\.com$/i, "Gist"],
  [/(^|\.)pastebin\.com$/i, "Pastebin"],
];

function refuse(code: string, message: string, extra: Partial<Refusal> = {}): { ok: false; refusal: Refusal } {
  return { ok: false, refusal: { code, message, ...extra } };
}

function segments(pathname: string): string[] {
  return pathname.split("/").map((part) => decodeURIComponent(part).trim()).filter(Boolean);
}

/** Parse a pasted link into the one source it names. */
export function parseSourceLink(input: string): { ok: true; link: SourceLink } | { ok: false; refusal: Refusal } {
  const raw = String(input ?? "").trim().replace(/^[<\s]+|[>\s]+$/g, "");
  if (!raw) return refuse("empty_link", "مفيش لينك. الصق لينك من GitHub.");
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return refuse("bad_link", "اللينك مش مفهوم. الصق لينك زي https://github.com/owner/repo");
  }
  const host = url.hostname.toLowerCase();
  const parts = segments(url.pathname);

  if (host === "github.com" || host === "www.github.com") {
    if (parts.length < 2) return refuse("bad_link", "اللينك ده مش مستودع. افتح المستودع أو الملف نفسه وابعت لينكه.");
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, "");
    const marker = (parts[2] ?? "").toLowerCase();
    if (!parts[2]) {
      return { ok: true, link: { kind: "repo", host, owner, repo, ref: null, path: "", url: `https://github.com/${owner}/${repo}` } };
    }
    if (marker === "tree" || marker === "blob" || marker === "raw") {
      const ref = parts[3] ?? "";
      const path = parts.slice(4).join("/");
      if (!ref) return refuse("bad_link", "اللينك ناقص. افتح الملف أو الفولدر نفسه في GitHub وابعت اللينك الكامل.");
      const kind = marker === "tree" && !path ? "repo" : marker === "tree" ? "folder" : "file";
      const shape = kind === "file" ? "blob" : "tree";
      return {
        ok: true,
        link: {
          kind,
          host,
          owner,
          repo,
          ref,
          path,
          url: kind === "repo" ? `https://github.com/${owner}/${repo}` : `https://github.com/${owner}/${repo}/${shape}/${ref}/${path}`,
        },
      };
    }
    return refuse("not_a_source", "اللينك ده صفحة في GitHub مش مستودع ولا ملف. افتح الملف نفسه وابعت لينكه.");
  }

  if (host === "raw.githubusercontent.com") {
    if (parts.length < 4) return refuse("bad_link", "لينك الملف الخام ناقص. ابعت لينك الملف من صفحة GitHub.");
    const [owner, repo, ref, ...rest] = parts;
    return {
      ok: true,
      link: {
        kind: "file",
        host,
        owner,
        repo,
        ref,
        path: rest.join("/"),
        url: `https://github.com/${owner}/${repo}/blob/${ref}/${rest.join("/")}`,
      },
    };
  }

  for (const [pattern, service] of SERVICES) {
    if (pattern.test(host)) {
      return refuse("unsupported_service", `اللينك ده من ${service}، وإحنا مش بنقرا من ${service} لسه. حط لينك من GitHub.`, { service });
    }
  }
  return refuse("unsupported_service", `مش بعرف أقرا من ${host}. حاليًا بنقرا من GitHub بس.`, { service: host });
}
