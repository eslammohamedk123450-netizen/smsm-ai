import { resolveMediaLibraryLoad, type MediaLibraryInput, type Settled } from "./library-load";
import type { MediaAsset, MediaFolder } from "./media-service";

const asset: MediaAsset = {
  id: "asset-1",
  featureKey: "general",
  url: "https://example.invalid/a.png",
  mimeType: "image/png",
  sizeBytes: 10,
  filename: "a.png",
  kind: "image",
  createdAt: "2026-12-09T00:00:00.000Z",
  width: 1,
  height: 1,
  durationSeconds: null,
  metadata: {},
};
const folder: MediaFolder = { id: "folder-1", name: "الشغل", createdAt: "2026-12-09T00:00:00.000Z", updatedAt: "2026-12-09T00:00:00.000Z" };

const ok = <T,>(value: T): Settled<T> => ({ status: "fulfilled", value });
const fail = <T,>(reason = new Error("missing")): Settled<T> => ({ status: "rejected", reason });

function input(overrides: Partial<MediaLibraryInput> = {}): MediaLibraryInput {
  return {
    assets: ok<MediaAsset[]>([asset]),
    jobs: ok([]),
    folders: ok<MediaFolder[]>([folder]),
    favorites: ok<string[]>(["asset-1"]),
    assetFolders: ok<Record<string, string>>({ "asset-1": "folder-1" }),
    isArabic: true,
    ...overrides,
  };
}

describe("resolveMediaLibraryLoad", () => {
  test("keeps the files visible when the optional folder and favourite tables are missing", () => {
    const state = resolveMediaLibraryLoad(input({
      folders: fail(),
      favorites: fail(),
      assetFolders: fail(),
    }));

    expect(state.error).toBeNull();
    expect(state.assets).toHaveLength(1);
    expect(state.favoriteIds).toEqual([]);
    expect(state.folders).toEqual([]);
    expect(state.notice).toContain("المجلدات");
    expect(state.notice).toContain("المفضلة");
  });

  test("keeps the files visible when the generation-jobs RPC is not deployed", () => {
    const state = resolveMediaLibraryLoad(input({ jobs: fail() }));

    expect(state.error).toBeNull();
    expect(state.assets).toHaveLength(1);
    expect(state.jobs).toEqual([]);
    expect(state.notice).toContain("المهام");
  });

  test("reports a real error when the file list itself cannot be read", () => {
    const state = resolveMediaLibraryLoad(input({ assets: fail() }));

    expect(state.error).not.toBeNull();
    expect(state.assets).toEqual([]);
  });

  test("has no notice when every read succeeds", () => {
    const state = resolveMediaLibraryLoad(input());

    expect(state.error).toBeNull();
    expect(state.notice).toBeNull();
    expect(state.folders).toHaveLength(1);
    expect(state.favoriteIds).toEqual(["asset-1"]);
  });
});
