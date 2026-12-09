import { describeRegistryDegradations } from "./registry-degradations";

describe("describeRegistryDegradations", () => {
  test("names the sections that could not be read instead of showing them as empty", () => {
    const message = describeRegistryDegradations(["prices"], true);

    expect(message).not.toBeNull();
    expect(message).toContain("أسعار نماذج النص");
  });

  test("lists every failed section", () => {
    const message = describeRegistryDegradations(["prices", "media_prices", "overview"], true);

    expect(message).toContain("أسعار نماذج النص");
    expect(message).toContain("أسعار نماذج الوسائط");
    expect(message).toContain("ملخص حالة النماذج");
  });

  test("says the rest of the registry is still usable", () => {
    const message = describeRegistryDegradations(["prices"], true);

    expect(message).toContain("باقي");
  });

  test("has nothing to report when every section loaded", () => {
    expect(describeRegistryDegradations([], true)).toBeNull();
  });
});
