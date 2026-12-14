import { createContext, useContext } from "react";

import type { LucideIcon } from "lucide-react";

export type MenuTone = "violet" | "sky" | "pink" | "emerald" | "amber" | "slate";

export interface ActiveNav {
  label: string;
  icon: LucideIcon;
  tone: MenuTone;
  groupLabel: string;
}

export const MENU_TONE_CLASS: Record<MenuTone, string> = {
  violet: "text-menu-violet",
  sky: "text-menu-sky",
  pink: "text-menu-pink",
  emerald: "text-menu-emerald",
  amber: "text-menu-amber",
  slate: "text-menu-slate",
};

const ActiveNavContext = createContext<ActiveNav | undefined>(undefined);

export const ActiveNavProvider = ActiveNavContext.Provider;

export const useActiveNav = (): ActiveNav | undefined => useContext(ActiveNavContext);
