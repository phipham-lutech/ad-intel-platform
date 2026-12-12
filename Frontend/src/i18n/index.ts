import i18next from "i18next";
import { initReactI18next } from "react-i18next";

export const DEFAULT_LOCALE = "vi";
export const DEFAULT_NAMESPACE = "common";

type Bundle = Record<string, unknown>;

const modules = import.meta.glob<Bundle>("../locales/*/*.json", { eager: true, import: "default" });

const buildResources = (): Record<string, Record<string, Bundle>> => {
  const resources: Record<string, Record<string, Bundle>> = {};
  for (const [path, bundle] of Object.entries(modules)) {
    const match = /\/locales\/([^/]+)\/([^/]+)\.json$/.exec(path);
    const locale = match?.[1];
    const namespace = match?.[2];
    if (locale === undefined || namespace === undefined) continue;
    (resources[locale] ??= {})[namespace] = bundle;
  }
  return resources;
};

export const i18n = i18next.createInstance();

void i18n.use(initReactI18next).init({
  resources: buildResources(),
  lng: DEFAULT_LOCALE,
  fallbackLng: DEFAULT_LOCALE,
  defaultNS: DEFAULT_NAMESPACE,
  ns: [DEFAULT_NAMESPACE],
  initAsync: false,
  interpolation: { escapeValue: false },
});
