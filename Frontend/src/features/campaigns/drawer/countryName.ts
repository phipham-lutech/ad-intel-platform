import { useMemo } from "react";
import { useTranslation } from "react-i18next";

const UNKNOWN_CODE = "ZZ";

export const useCountryName = (): ((code: string) => string) => {
  const { t } = useTranslation("campaigns");
  const names = useMemo(() => new Intl.DisplayNames(["vi"], { type: "region", fallback: "code" }), []);
  return (code) => {
    if (code.toUpperCase() === UNKNOWN_CODE) return t("drawer.country.unknown");
    try {
      return names.of(code.toUpperCase()) ?? code;
    } catch {
      return code;
    }
  };
};
