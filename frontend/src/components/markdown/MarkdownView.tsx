import { useMemo } from "react";
import MarkdownIt from "markdown-it";
import taskLists from "markdown-it-task-lists";
import { resolveFileUrl } from "@/api/client";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";

const PUSHIKOO_FILE_PREFIX = "pushikoo://files/";

function createPushikooMarkdown(
  resolveFile: (id: string) => string | null,
  missingText: (id: string) => string,
): MarkdownIt {
  // Strictly follow pushikoo-md-1 (protocol/markdown.md):
  // - CommonMark + GFM tables + strikethrough + task lists
  // - NO raw HTML (html: false escapes tags as literal text)
  // - NO GFM extended autolinks (linkify: false)
  const md = new MarkdownIt({
    html: false,
    linkify: false,
    typographer: false,
    breaks: false,
  });

  md.use(taskLists, { enabled: false, label: false });

  // Override validateLink to allow pushikoo://files/ references while blocking unsafe schemes
  const defaultValidateLink = md.validateLink.bind(md);
  md.validateLink = (url: string) => {
    if (url.startsWith(PUSHIKOO_FILE_PREFIX)) return true;
    const lowered = url.trim().toLowerCase();
    if (
      lowered.startsWith("javascript:") ||
      lowered.startsWith("vbscript:") ||
      lowered.startsWith("data:") ||
      lowered.startsWith("file:")
    ) {
      return false;
    }
    return defaultValidateLink(url);
  };

  // Resolve pushikoo://files/<id> in links
  const defaultLinkOpen =
    md.renderer.rules.link_open ??
    ((tokens, idx, options, _env, self) =>
      self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const hrefIdx = token.attrIndex("href");
    if (hrefIdx >= 0) {
      const href = token.attrs?.[hrefIdx]?.[1] ?? "";
      if (href.startsWith(PUSHIKOO_FILE_PREFIX)) {
        const fileId = href.slice(PUSHIKOO_FILE_PREFIX.length);
        const resolved = resolveFile(fileId);
        if (resolved) {
          token.attrs![hrefIdx]![1] = resolved;
        } else {
          token.attrs![hrefIdx]![1] = "#";
          token.attrSet("data-missing-file", fileId);
        }
      }
      token.attrSet("target", "_blank");
      token.attrSet("rel", "noopener noreferrer");
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  // Resolve pushikoo://files/<id> in images
  const defaultImage =
    md.renderer.rules.image ??
    ((tokens, idx, options, _env, self) =>
      self.renderToken(tokens, idx, options));

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const srcIdx = token.attrIndex("src");
    if (srcIdx >= 0) {
      const src = token.attrs?.[srcIdx]?.[1] ?? "";
      if (src.startsWith(PUSHIKOO_FILE_PREFIX)) {
        const fileId = src.slice(PUSHIKOO_FILE_PREFIX.length);
        const resolved = resolveFile(fileId);
        if (resolved) {
          token.attrs![srcIdx]![1] = resolved;
          token.attrSet("loading", "lazy");
        } else {
          const escaped = md.utils.escapeHtml(missingText(fileId));
          return `<span class="inline-block rounded border border-dashed px-2 py-1 text-xs text-muted-foreground">${escaped}</span>`;
        }
      }
    }
    return defaultImage(tokens, idx, options, env, self);
  };

  return md;
}

export function MarkdownView({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const { t } = useTranslation();

  const html = useMemo(() => {
    const md = createPushikooMarkdown(resolveFileUrl, (id) =>
      t("messages.imageUnavailable", { id }),
    );
    return md.render(content ?? "");
  }, [content, t]);

  return (
    <div
      className={cn("pushikoo-prose", className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
