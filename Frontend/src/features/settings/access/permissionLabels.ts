import { useTranslation } from "react-i18next";

const plain = (name: string): string => name.replaceAll("_", " ");

export interface PermissionLabels {
  feature: (name: string) => string;
  action: (name: string) => string;
}

// A feature or action that the server adds later still shows, under its own key.
export const usePermissionLabels = (): PermissionLabels => {
  const { t } = useTranslation("settingsAccess");
  return {
    feature: (name) => t(`features.${name}`, { defaultValue: plain(name) }),
    action: (name) => t(`actions.${name}`, { defaultValue: plain(name) }),
  };
};
