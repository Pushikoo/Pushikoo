/**
 * Generates offline SVG data-URI preview images for mock file records.
 */
export function makeSvgDataUrl(
  title: string,
  subtitle: string,
  fromColor: string,
  toColor: string,
  width = 800,
  height = 480,
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${fromColor}"/>
      <stop offset="100%" stop-color="${toColor}"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#g)" rx="16"/>
  <circle cx="${Math.round(width * 0.82)}" cy="${Math.round(height * 0.22)}" r="${Math.round(height * 0.28)}" fill="white" fill-opacity="0.12"/>
  <circle cx="${Math.round(width * 0.16)}" cy="${Math.round(height * 0.82)}" r="${Math.round(height * 0.24)}" fill="white" fill-opacity="0.10"/>
  <rect x="44" y="44" width="${width - 88}" height="${height - 88}" rx="12" fill="none" stroke="white" stroke-opacity="0.22" stroke-width="2"/>
  <text x="50%" y="46%" dominant-baseline="middle" text-anchor="middle" font-family="system-ui, sans-serif" font-size="36" font-weight="700" fill="white">${esc(title)}</text>
  <text x="50%" y="56%" dominant-baseline="middle" text-anchor="middle" font-family="ui-monospace, monospace" font-size="18" fill="white" fill-opacity="0.88">${esc(subtitle)}</text>
</svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
