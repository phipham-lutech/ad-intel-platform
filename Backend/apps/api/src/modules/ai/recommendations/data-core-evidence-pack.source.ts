import { evidencePackV1 } from "@adintel/contracts";

import { EvidencePackUnavailableError } from "./evidence-pack.source";

import type { EvidencePackSource } from "./evidence-pack.source";
import type { EvaluationForRecommendation } from "./recommendations.types";
import type { DataCoreOptions } from "../../analytics/data-core.client";

type Fetch = typeof fetch;

// The Evidence Pack of an Evaluation, built by data-core (spec 12, ADR 0005): it replays the Evaluation of the App and
// OS to get what each Gate observed, which the stored row does not keep. The api sends the App the Evaluation belongs
// to as the App Scope and relays the pack; it does not read or compute a number of it.
export class DataCoreEvidencePackSource implements EvidencePackSource {
  constructor(
    private readonly options: DataCoreOptions,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  async packFor(evaluation: EvaluationForRecommendation): Promise<evidencePackV1.EvidencePack> {
    const { baseUrl, token, timeoutMs } = this.options;
    if (baseUrl === null) throw new EvidencePackUnavailableError("DATA_CORE_URL is not set");

    let response: Response;
    try {
      response = await this.fetchFn(`${baseUrl}/internal/analytics/evidence-pack`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify({ evaluation_id: evaluation.id, app_ids: [evaluation.appId] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new EvidencePackUnavailableError(
        error instanceof Error ? `${error.name}: ${error.message}` : "request to data-core failed",
      );
    }
    if (!response.ok) {
      throw new EvidencePackUnavailableError(`data-core answered ${String(response.status)} for the Evidence Pack`);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new EvidencePackUnavailableError("the Evidence Pack answer is not JSON");
    }
    const parsed = evidencePackV1.EvidencePack.safeParse(payload);
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path.map(String).join(".") ?? "";
      throw new EvidencePackUnavailableError(`the Evidence Pack breaks the contract at ${path === "" ? "body" : path}`);
    }
    return parsed.data;
  }
}
