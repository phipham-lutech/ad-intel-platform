// data-core refuses a payload larger than INGEST_MAX_PAYLOAD_MB (64 by default) once decompressed; stay well below it.
export const DEFAULT_MAX_STRUCTURE_BYTES = 32 * 1024 * 1024;

export interface StructurePayload {
  part?: string;
  payload: string;
}

type Snapshot = Record<string, unknown>;

// Envelope of a part ({"advertiser_id":"…","section":[]}) next to its rows.
const ENVELOPE_BYTES = 256;

function chunkRows(rows: readonly unknown[], budget: number): unknown[][] {
  const chunks: unknown[][] = [];
  let current: unknown[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (current.length > 0 && bytes + size > budget) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

// A snapshot that fits goes out whole. A larger one goes out as one part per slice of a section, each part keeping
// the advertiser id: data-core upserts every part on its own and gives an ad whose campaign it has not seen yet a
// placeholder, so the parts may land in any order. Parts are named after their section and slice so an unchanged
// slice keeps its SHA-256 and is not published again.
export function structurePayloads(snapshot: Snapshot, maxBytes: number): StructurePayload[] {
  const whole = JSON.stringify(snapshot);
  if (Buffer.byteLength(whole) <= maxBytes) {
    return [{ payload: whole }];
  }
  const advertiserId = snapshot.advertiser_id;
  const parts: StructurePayload[] = [];
  for (const [section, value] of Object.entries(snapshot)) {
    if (section === "advertiser_id" || !Array.isArray(value)) {
      continue;
    }
    chunkRows(value, maxBytes - ENVELOPE_BYTES).forEach((rows, index) => {
      parts.push({
        part: `${section}-${String(index + 1)}`,
        payload: JSON.stringify({ advertiser_id: advertiserId, [section]: rows }),
      });
    });
  }
  return parts;
}
