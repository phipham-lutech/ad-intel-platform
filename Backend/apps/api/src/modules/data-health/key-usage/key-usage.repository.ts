export const KEY_USAGE_REPOSITORY = Symbol("KEY_USAGE_REPOSITORY");

// Days are in Asia/Ho_Chi_Minh. A platform key is a row of credentials; an AI key is a row of llm_keys.
export interface KeyRecord {
  readonly id: string;
  readonly type: "platform" | "ai";
  readonly provider: string;
  readonly label: string | null;
  readonly status: "active" | "error" | "disabled" | "cooling" | "inactive";
  readonly lastErrorCode: string | null;
  readonly cooldownUntil: Date | null;
  // The first day whose requests were counted. Null while nothing has been counted for any platform key yet.
  readonly countedFrom: string | null;
}

export interface KeyDayRequests {
  readonly keyId: string;
  readonly date: string;
  readonly requests: number;
}

export interface KeyUsageRepository {
  listKeys(): Promise<KeyRecord[]>;
  // Only the days with at least one request. Without a key it covers every key.
  requestsByDay(from: string, to: string, keyId?: string): Promise<KeyDayRequests[]>;
}
