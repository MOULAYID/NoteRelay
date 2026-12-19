/** Build a media identifier without unrelated query data or fragments. */
export function normalizeMediaUrl(value: string): string {
  const url = new URL(value);
  const hostname = url.hostname;
  const isYouTube =
    hostname === "youtube.com" || hostname.endsWith(".youtube.com");
  const base = `${url.origin}${url.pathname}`;
  if (!isYouTube) return base;
  const query = new URLSearchParams({ v: url.searchParams.get("v") ?? "" });
  return `${base}?${query}`;
}
