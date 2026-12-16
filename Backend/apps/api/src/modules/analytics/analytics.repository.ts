import type { AppScope } from "../iam/rbac/app-scope";

export const ANALYTICS_READ_REPOSITORY = Symbol("ANALYTICS_READ_REPOSITORY");

export interface CampaignHeader {
  id: string;
  adAccountId: string;
  externalId: string;
  appId: string;
}

export interface RecommendationHeader {
  id: string;
  verdict: "scale" | "hold" | "cut" | "refresh_creative" | "insufficient_evidence";
  status: "shown" | "accepted" | "rejected";
}

export type MediaKind = "video" | "image" | "playable";
export type AttributeSource = "manual" | "enrichment" | "naming" | "ai";

export interface CreativeAttributeRow {
  attribute: string;
  value: string;
  source: AttributeSource;
  // Decimal string as stored, for example "0.950".
  confidence: string;
}

export interface CreativeFacts {
  kind: MediaKind | null;
  thumbnailUrl: string | null;
  attributes: CreativeAttributeRow[];
}

export type FormulaWeights = Record<"rev" | "acq" | "conv" | "ret" | "stab" | "trust", string>;

// Structure the dashboard shows next to the numbers data-core returns: names, ids, Attributes, the formula weights and
// the latest Recommendation. Nothing here is a metric. Methods that read App data take the caller's AppScope.
export interface AnalyticsReadRepository {
  // Every App id, for a user whose App Scope covers all Apps. data-core needs the explicit list (empty means none).
  allAppIds(): Promise<string[]>;
  appNames(appIds: readonly string[]): Promise<Map<string, string>>;
  findCampaign(scope: AppScope, campaignId: string): Promise<CampaignHeader | null>;
  // True when an Ad of an App inside the scope shows the Creative; a Creative of other Apps does not exist here.
  creativeVisible(scope: AppScope, creativeId: string): Promise<boolean>;
  latestCampaignRecommendation(campaignId: string): Promise<RecommendationHeader | null>;
  formulaWeights(formulaVersionId: string): Promise<FormulaWeights | null>;
  creativeFacts(creativeIds: readonly string[]): Promise<Map<string, CreativeFacts>>;
}
