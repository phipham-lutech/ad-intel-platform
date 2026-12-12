import { headerValue } from "./http";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../openapi/contract/endpoint";

import type { HttpRequest, HttpReply } from "./http";

export interface CookieOptions {
  cookieSecure: boolean;
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (header === undefined) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const raw = part.slice(index + 1).trim();
    if (cookies.has(name)) continue;
    try {
      cookies.set(name, decodeURIComponent(raw));
    } catch {
      cookies.set(name, raw);
    }
  }
  return cookies;
}

export function readSessionId(request: HttpRequest): string | undefined {
  const value = parseCookies(headerValue(request, "cookie")).get(SESSION_COOKIE);
  return value === undefined || value === "" ? undefined : value;
}

function serialize(name: string, value: string, attributes: string[]): string {
  return [`${name}=${encodeURIComponent(value)}`, "Path=/", "SameSite=Lax", ...attributes].join("; ");
}

export function writeSessionCookies(
  reply: HttpReply,
  sessionId: string,
  csrfToken: string,
  options: CookieOptions,
): void {
  const secure = options.cookieSecure ? ["Secure"] : [];
  reply.header("set-cookie", [
    serialize(SESSION_COOKIE, sessionId, ["HttpOnly", ...secure]),
    serialize(CSRF_COOKIE, csrfToken, secure),
  ]);
}

export function clearSessionCookies(reply: HttpReply, options: CookieOptions): void {
  const secure = options.cookieSecure ? ["Secure"] : [];
  reply.header("set-cookie", [
    serialize(SESSION_COOKIE, "", ["HttpOnly", "Max-Age=0", ...secure]),
    serialize(CSRF_COOKIE, "", ["Max-Age=0", ...secure]),
  ]);
}
