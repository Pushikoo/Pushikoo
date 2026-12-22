/** Where to go after login. Only same-origin absolute paths are accepted. */
export function loginTarget(search: string): string | null {
  const next = new URLSearchParams(search).get("next");
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return null;
  }
  if (
    decoded.startsWith("//") ||
    decoded.includes("\\") ||
    [...decoded].some((c) => c.charCodeAt(0) < 32) ||
    next === "/login" ||
    next.startsWith("/login?")
  ) {
    return null;
  }
  return next;
}

/** Plugin pages are served by the host, outside the single-page app. */
export function isServerPage(path: string): boolean {
  return path.startsWith("/plugins/") && path.split("/")[3] === "ui";
}

export function loginPath(path: string): string {
  return path === "/" ? "/login" : `/login?${new URLSearchParams({ next: path })}`;
}
