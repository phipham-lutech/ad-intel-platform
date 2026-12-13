import { METRIC_NAMES, scrapeGauge, type CollectFailureHandler, type GaugeSample } from "./metrics";

import type { Registry } from "prom-client";

export interface StreamGroupInfo {
  name: string;
  lag: number | null;
  pending: number;
}

export interface StreamSource {
  groups(stream: string): Promise<readonly StreamGroupInfo[]>;
  length(stream: string): Promise<number>;
}

export const NO_GROUP = "(none)";

export interface RedisStreamClient {
  xinfo(...args: string[]): Promise<unknown>;
  xlen(stream: string): Promise<number>;
}

function pairsOf(entry: unknown): Map<string, unknown> {
  const pairs = new Map<string, unknown>();
  if (Array.isArray(entry)) {
    for (let index = 0; index + 1 < entry.length; index += 2) pairs.set(String(entry[index]), entry[index + 1]);
  }
  return pairs;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function redisStreamSource(redis: RedisStreamClient): StreamSource {
  return {
    async groups(stream) {
      let raw: unknown;
      try {
        raw = await redis.xinfo("GROUPS", stream);
      } catch (error) {
        if (error instanceof Error && /no such key/i.test(error.message)) return [];
        throw error;
      }
      if (!Array.isArray(raw)) return [];
      return raw.map((entry) => {
        const pairs = pairsOf(entry);
        return {
          name: String(pairs.get("name")),
          lag: asNumber(pairs.get("lag")),
          pending: asNumber(pairs.get("pending")) ?? 0,
        };
      });
    },
    length: (stream) => redis.xlen(stream),
  };
}

// Lag is how many entries a consumer group has not been delivered yet. A stream nobody reads is reported as its whole
// length under group "(none)", so a stopped consumer shows up as growth instead of as silence.
export function registerStreamLagMetrics(
  registry: Registry,
  source: StreamSource,
  streams: readonly string[],
  onFailure: CollectFailureHandler = () => undefined,
): void {
  const collect = async (): Promise<{ lag: GaugeSample[]; pending: GaugeSample[] }> => {
    const lag: GaugeSample[] = [];
    const pending: GaugeSample[] = [];
    for (const stream of streams) {
      const groups = await source.groups(stream);
      if (groups.length === 0) lag.push({ labels: { stream, group: NO_GROUP }, value: await source.length(stream) });
      for (const group of groups) {
        const labels = { stream, group: group.name };
        if (group.lag !== null) lag.push({ labels, value: group.lag });
        pending.push({ labels, value: group.pending });
      }
    }
    return { lag, pending };
  };
  let inflight: Promise<{ lag: GaugeSample[]; pending: GaugeSample[] }> | null = null;
  const shared = (): Promise<{ lag: GaugeSample[]; pending: GaugeSample[] }> => {
    inflight ??= collect().finally(() => {
      inflight = null;
    });
    return inflight;
  };
  const labelNames = ["stream", "group"];
  scrapeGauge(
    registry,
    {
      name: METRIC_NAMES.streamLag,
      help: "Redis Stream entries not yet delivered to a consumer group",
      labelNames,
      collector: "stream_lag",
    },
    async () => (await shared()).lag,
    onFailure,
  );
  scrapeGauge(
    registry,
    {
      name: METRIC_NAMES.streamPending,
      help: "Redis Stream entries delivered but not acknowledged (XPENDING)",
      labelNames,
      collector: "stream_pending",
    },
    async () => (await shared()).pending,
    onFailure,
  );
}
