import type { ScryptParams } from "./password";

export const AUTH_OPTIONS = Symbol("AUTH_OPTIONS");

export interface AuthOptions {
  cookieSecure: boolean;
  scryptParams: ScryptParams;
  now: () => Date;
}
