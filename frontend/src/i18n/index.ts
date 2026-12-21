import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import zh from "./locales/zh.json";

export type AppLocale = "zh" | "en";

const STORAGE_KEY = "pushikoo.locale";

function getInitialLocale(): AppLocale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {
    // ignore
  }
  return "zh";
}

async function ensureLocaleLoaded(locale: AppLocale) {
  if (locale === "zh" || i18n.hasResourceBundle("en", "translation")) return;
  const enModule = await import("./locales/en.json");
  i18n.addResourceBundle("en", "translation", enModule.default, true, true);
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

if (initialLocale === "en") {
  void ensureLocaleLoaded("en").then(() => i18n.changeLanguage("en"));
}

export function setAppLocale(locale: AppLocale) {
  void ensureLocaleLoaded(locale).then(() => i18n.changeLanguage(locale));
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // ignore
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }
}

export default i18n;
