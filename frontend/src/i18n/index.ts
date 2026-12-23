import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import zh from "./locales/zh.json";
import en from "./locales/en.json";
import ja from "./locales/ja.json";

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

const initialLocale = getInitialLocale();

// All three bundles are compact and loaded eagerly to prevent a Chinese flash on en/ja first paint.
void i18n.use(initReactI18next).init({
  resources: {
    zh: { translation: zh },
    en: { translation: en },
    ja: { translation: ja },
  },
  lng: initialLocale,
  fallbackLng: "zh",
  interpolation: {
    escapeValue: false,
  },
});

if (typeof document !== "undefined") {
  document.documentElement.lang = toHtmlLang(initialLocale);
}

export function setAppLocale(locale: AppLocale) {
  void i18n.changeLanguage(locale);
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
