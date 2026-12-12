import type { Schemas } from "../../api/client";

export const LOGIN_PATH = "/login";
export const TWO_FACTOR_PATH = "/account/2fa";

export const safeRedirect = (raw: unknown): string => {
  if (typeof raw !== "string") return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  if (raw === LOGIN_PATH || raw.startsWith(`${LOGIN_PATH}?`)) return "/";
  return raw;
};

export const mustSetUpTwoFactor = (user: Pick<Schemas["CurrentUser"], "two_factor_enabled" | "two_factor_required">) =>
  user.two_factor_required && !user.two_factor_enabled;

export const postLoginTarget = (user: Schemas["CurrentUser"], redirect: unknown): string =>
  mustSetUpTwoFactor(user) ? TWO_FACTOR_PATH : safeRedirect(redirect);

export const loginPathFor = (current: string): string =>
  current === "/" || current === "" ? LOGIN_PATH : `${LOGIN_PATH}?redirect=${encodeURIComponent(current)}`;
