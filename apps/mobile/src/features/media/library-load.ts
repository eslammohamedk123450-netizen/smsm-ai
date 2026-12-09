import type { MediaAsset, MediaFolder, MediaGenerationJob } from "./media-service";

export type Settled<T> =
  | { status: "fulfilled"; value: T }
  | { status: "rejected"; reason: unknown };

export interface MediaLibraryInput {
  assets: Settled<MediaAsset[]>;
  jobs: Settled<MediaGenerationJob[]>;
  folders: Settled<MediaFolder[]>;
  favorites: Settled<string[]>;
  assetFolders: Settled<Record<string, string>>;
  isArabic: boolean;
}

export interface MediaLibraryState {
  assets: MediaAsset[];
  jobs: MediaGenerationJob[];
  folders: MediaFolder[];
  favoriteIds: string[];
  assetFolderIds: Record<string, string>;
  error: string | null;
  notice: string | null;
}

/**
 * The file list is the library. Folders, favourites, asset placement and the
 * generation-job list are extras: when one of them cannot be read (for example
 * because its migration or RPC is not deployed yet) the files stay visible and
 * the screen says which extra is unavailable, instead of failing as a whole.
 */
export function resolveMediaLibraryLoad(input: MediaLibraryInput): MediaLibraryState {
  const unavailable: string[] = [];
  if (input.jobs.status === "rejected") {
    unavailable.push(input.isArabic ? "المهام" : "running jobs");
  }
  const organizationUnavailable = input.folders.status === "rejected"
    || input.favorites.status === "rejected"
    || input.assetFolders.status === "rejected";
  if (organizationUnavailable) {
    unavailable.push(input.isArabic ? "المجلدات والمفضلة" : "folders and favourites");
  }

  const state: MediaLibraryState = {
    assets: input.assets.status === "fulfilled" ? input.assets.value : [],
    jobs: input.jobs.status === "fulfilled" ? input.jobs.value : [],
    folders: input.folders.status === "fulfilled" ? input.folders.value : [],
    favoriteIds: input.favorites.status === "fulfilled" ? input.favorites.value : [],
    assetFolderIds: input.assetFolders.status === "fulfilled" ? input.assetFolders.value : {},
    error: null,
    notice: null,
  };

  if (input.assets.status === "rejected") {
    state.error = input.isArabic ? "تعذر تحميل مكتبتك. أعد المحاولة." : "Could not load your library. Try again.";
  }
  if (unavailable.length > 0) {
    state.notice = input.isArabic
      ? `ملفاتك ظاهرة، لكن ${unavailable.join(" و")} غير متاحة على الخادم حاليًا.`
      : `Your files are shown, but ${unavailable.join(" and ")} are unavailable on the server right now.`;
  }
  return state;
}
