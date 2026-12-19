import { describe, expect, it } from "vitest";
import { normalizeMediaUrl } from "../src/domain/media-url";

describe("media URL identity", () => {
  it.each(["youtube.com", "www.youtube.com", "music.youtube.com"])(
    "keeps only the video ID on %s",
    (hostname) => {
      const url = `https://${hostname}/watch?v=sample&feature=share#player`;
      expect(normalizeMediaUrl(url)).toBe(`https://${hostname}/watch?v=sample`);
    },
  );

  it("does not keep parameters on other media hosts", () => {
    expect(
      normalizeMediaUrl("https://example.test/lecture?v=sample#player"),
    ).toBe("https://example.test/lecture");
  });

  it("rejects malformed hosts", () => {
    expect(() => normalizeMediaUrl("https://bad host.invalid")).toThrow();
  });
});
