/** The hosted bookmark accepts its destination only from the deployment configuration. */
export function pmLaptopUrl(configured: string | undefined, query: URLSearchParams): URL | null {
  let url: URL;
  try {
    url = new URL(configured || "");
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" || !url.hostname.endsWith(".ts.net") ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash
  ) return null;

  const session = query.get("session");
  const view = query.get("view");
  if (session) {
    url.hash = `/delivery/session/${encodeURIComponent(session)}`;
  } else if (view === "board") {
    const filters = new URLSearchParams({ view: "board" });
    const search = query.get("q");
    if (search) filters.set("q", search);
    url.hash = `/explore?${filters}`;
  } else if (view === "delivery") {
    url.hash = "/delivery";
  } else if (view === "usage") {
    url.hash = "/analytics";
  }
  // Without a Location fragment, browsers carry the original #/… shortcut over the redirect.
  return url;
}
