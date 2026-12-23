const ROLE_SEGMENT = "(?:getter|processer|pusher)";
const PREFIX_ROLE_RE = new RegExp(`^pushikoo-${ROLE_SEGMENT}-`, "i");
const SUFFIX_ROLE_RE = new RegExp(`-${ROLE_SEGMENT}$`, "i");

/**
 * Extracts a concise plugin display name from canonical `pushikoo-*` package names.
 * Handles both `pushikoo-<name>-<role>` and `pushikoo-<role>-<name>`.
 */
export function shortPluginName(pluginName: string): string {
  const trimmed = pluginName.trim();
  if (!trimmed) return "";
  const shortened = trimmed
    .replace(PREFIX_ROLE_RE, "")
    .replace(/^pushikoo-/i, "")
    .replace(SUFFIX_ROLE_RE, "");
  return shortened || trimmed;
}

export interface ParsedInstanceLabel {
  fullLabel: string;
  fullPlugin: string;
  shortPlugin: string;
  instanceName: string;
  display: string;
}

/**
 * Parses backend/mock instance labels into short display parts.
 * Supports dot-separated labels (`pushikoo-pusher-onebot.AmiyaToLangwo`)
 * and slash-separated labels (`pushikoo-weibo-getter / ArkNGroup`).
 */
export function parseInstanceLabel(rawLabel: string): ParsedInstanceLabel {
  const fullLabel = rawLabel.trim();
  if (!fullLabel) {
    return {
      fullLabel: "",
      fullPlugin: "",
      shortPlugin: "",
      instanceName: "",
      display: "",
    };
  }

  let fullPlugin = "";
  let instanceName = "";

  const slashIdx = fullLabel.indexOf(" / ");
  if (slashIdx >= 0) {
    fullPlugin = fullLabel.slice(0, slashIdx).trim();
    instanceName = fullLabel.slice(slashIdx + 3).trim();
  } else {
    const dotIdx = fullLabel.indexOf(".");
    if (dotIdx >= 0) {
      fullPlugin = fullLabel.slice(0, dotIdx).trim();
      instanceName = fullLabel.slice(dotIdx + 1).trim();
    } else {
      fullPlugin = fullLabel;
    }
  }

  const shortPlugin = shortPluginName(fullPlugin);
  const display = instanceName
    ? `${shortPlugin} · ${instanceName}`
    : shortPlugin;

  return {
    fullLabel,
    fullPlugin,
    shortPlugin,
    instanceName,
    display,
  };
}

export function formatInstanceLabel(
  pluginNameOrLabel: string,
  identifier?: string,
): string {
  if (identifier !== undefined) {
    const short = shortPluginName(pluginNameOrLabel);
    return identifier ? `${short} · ${identifier}` : short;
  }
  return parseInstanceLabel(pluginNameOrLabel).display;
}
