/**
 * Formats a config path into the backend's escaped dot-path representation
 * (matches `backend/src/pushikoo/configuration.py::path_name`).
 */
export function formatSecretPath(path: readonly (string | number)[]): string {
  return path
    .map((segment) =>
      String(segment).replace(/\\/g, "\\\\").replace(/\./g, "\\."),
    )
    .join(".");
}

/**
 * Splits a backend-escaped dot-path back into raw path segments.
 */
export function parseSecretPath(escaped: string): string[] {
  if (!escaped) return [];
  const parts: string[] = [];
  let current = "";
  let escaping = false;

  for (let i = 0; i < escaped.length; i++) {
    const ch = escaped[i]!;
    if (escaping) {
      current += ch;
      escaping = false;
    } else if (ch === "\\") {
      escaping = true;
    } else if (ch === ".") {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (escaping) {
    current += "\\";
  }
  parts.push(current);
  return parts;
}
