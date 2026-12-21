import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import zh from "./locales/zh.json";

export type AppLocale = "zh" | "en" | "ja";

const STORAGE_KEY = "pushikoo.locale";

function isAppLocale(value: string | null | undefined): value is AppLocale {
  return value === "zh" || value === "en" || value === "ja";
}

function getInitialLocale(): AppLocale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isAppLocale(saved)) return saved;
  } catch {
    // ignore storage errors
  }

  if (typeof navigator !== "undefined" && navigator.language) {
    const lang = navigator.language.toLowerCase();
    if (lang.startsWith("ja")) return "ja";
    if (lang.startsWith("en")) return "en";
    if (lang.startsWith("zh")) return "zh";
  }

  return "zh";
}

function toHtmlLang(locale: AppLocale): string {
  if (locale === "ja") return "ja";
  if (locale === "en") return "en";
  return "zh-CN";
}

async function ensureLocaleLoaded(locale: AppLocale) {
  if (locale === "zh" || i18n.hasResourceBundle(locale, "translation")) return;
  const mod =
    locale === "ja"
      ? await import("./locales/ja.json")
      : await import("./locales/en.json");
  i18n.addResourceBundle(locale, "translation", mod.default, true, true);
}

const initialLocale = getInitialLocale();

void i18n.use(initReactI18next).init({
  resources: {
    zh: { translation: zh },
  },
  lng: "zh",
  fallbackLng: "zh",
  interpolation: {
    escapeValue: false,
  },
});

if (typeof document !== "undefined") {
  document.documentElement.lang = toHtmlLang(initialLocale);
}

if (initialLocale !== "zh") {
  void ensureLocaleLoaded(initialLocale).then(() =>
    i18n.changeLanguage(initialLocale),
  );
}

export function setAppLocale(locale: AppLocale) {
  void ensureLocaleLoaded(locale).then(() => i18n.changeLanguage(locale));
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // ignore storage errors
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = toHtmlLang(locale);
  }
}

export default i18n;
