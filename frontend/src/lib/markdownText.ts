const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (match, hex: string) => {
      const code = parseInt(hex, 16);
      if (Number.isNaN(code) || code < 0 || code > 0x10ffff) return match;
      return String.fromCodePoint(code);
    })
    .replace(/&#(\d+);/g, (match, dec: string) => {
      const code = parseInt(dec, 10);
      if (Number.isNaN(code) || code < 0 || code > 0x10ffff) return match;
      return String.fromCodePoint(code);
    })
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => {
      const lower = name.toLowerCase();
      return lower in NAMED_ENTITIES ? NAMED_ENTITIES[lower]! : match;
    });
}

/**
 * Converts a Markdown snippet (including escaped punctuation, HTML entities,
 * and `pushikoo://` image syntax) into clean single-line plain text for list previews.
 */
export function markdownToPlainText(
  input: string | null | undefined,
  imagePlaceholder = "[图片]",
): string {
  if (!input) return "";

  let text = decodeHtmlEntities(input);

  // Replace images ![alt](url) with a compact placeholder
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ` ${imagePlaceholder} `);
  // Handle truncated image syntax at the end of backend excerpts (e.g. `![](pushikoo://fil...`)
  text = text.replace(/!\[[^\]]*\]\([^)]*$/g, ` ${imagePlaceholder}`);

  // Replace links [label](url) with their visible label
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Handle truncated link syntax at the end of excerpts
  text = text.replace(/\[([^\]]+)\]\([^)]*$/g, "$1");

  // Strip block prefixes (headings, blockquotes, list markers) BEFORE unescaping literal escapes
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "");

  // Unescape markdown backslash escapes like \#, \*, \_, \[, \]
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1");

  // Remove fenced code markers and inline code backticks
  text = text.replace(/```[^\n]*\n?/g, " ");
  text = text.replace(/`([^`]*)`/g, "$1");

  // Strip emphasis / strikethrough markers
  text = text.replace(/(\*\*|__|\*|_|~~)/g, "");

  // Strip simple HTML tags left over
  text = text.replace(/<[^>]+>/g, " ");

  // Collapse whitespace and newlines
  return text.replace(/\s+/g, " ").trim();
}

export interface PreviewText {
  title: string;
  excerpt: string;
  derivedFromBody: boolean;
}

/**
 * Produces consistent title + excerpt lines for message/item list rows.
 * When `rawTitle` is blank, uses the leading `maxTitleChars` characters of
 * cleaned body/excerpt text as the title.
 */
export function buildPreviewText(
  rawTitle: string | null | undefined,
  rawBodyOrExcerpt: string | null | undefined,
  options?: {
    imagePlaceholder?: string;
    maxTitleChars?: number;
    emptyFallback?: string;
  },
): PreviewText {
  const imagePlaceholder = options?.imagePlaceholder ?? "[图片]";
  const maxTitleChars = options?.maxTitleChars ?? 40;
  const emptyFallback = options?.emptyFallback ?? "—";

  const cleanTitle = markdownToPlainText(rawTitle, imagePlaceholder);
  const cleanBody = markdownToPlainText(rawBodyOrExcerpt, imagePlaceholder);

  if (cleanTitle) {
    return {
      title: cleanTitle,
      excerpt: cleanBody,
      derivedFromBody: false,
    };
  }

  if (cleanBody) {
    const chars = Array.from(cleanBody);
    const derived =
      chars.length > maxTitleChars
        ? `${chars.slice(0, maxTitleChars).join("").trim()}…`
        : cleanBody;
    return {
      title: derived,
      excerpt: "",
      derivedFromBody: true,
    };
  }

  return {
    title: emptyFallback,
    excerpt: "",
    derivedFromBody: false,
  };
}
