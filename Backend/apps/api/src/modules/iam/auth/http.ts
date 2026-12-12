export interface HttpRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  auth?: AuthContext;
}

export interface HttpReply {
  header(name: string, value: string | string[]): unknown;
}

export interface AuthContext {
  sessionId: string;
  userId: string;
  csrfToken: string;
}

export function headerValue(request: HttpRequest, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}
