import type { AppScope } from "../../iam/rbac/app-scope";
import type {
  AnalyticsReadRepository,
  CampaignHeader,
  CreativeFacts,
  FormulaWeights,
  RecommendationHeader,
} from "../analytics.repository";

export class MemoryAnalyticsRepository implements AnalyticsReadRepository {
  readonly apps = new Map<string, string>();
  readonly campaigns = new Map<string, CampaignHeader>();
  readonly weights = new Map<string, FormulaWeights>();
  readonly recommendations = new Map<string, RecommendationHeader>();
  readonly creatives = new Map<string, CreativeFacts>();
  // Creative id to the App of the Ads that show it.
  readonly creativeApps = new Map<string, string>();

  allAppIds(): Promise<string[]> {
    return Promise.resolve([...this.apps.keys()].sort());
  }

  appNames(appIds: readonly string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const id of appIds) {
      const name = this.apps.get(id);
      if (name !== undefined) names.set(id, name);
    }
    return Promise.resolve(names);
  }

  findCampaign(scope: AppScope, campaignId: string): Promise<CampaignHeader | null> {
    const header = this.campaigns.get(campaignId);
    return Promise.resolve(header !== undefined && scope.allows(header.appId) ? header : null);
  }

  creativeVisible(scope: AppScope, creativeId: string): Promise<boolean> {
    const appId = this.creativeApps.get(creativeId);
    return Promise.resolve(appId !== undefined && scope.allows(appId));
  }

  latestCampaignRecommendation(campaignId: string): Promise<RecommendationHeader | null> {
    return Promise.resolve(this.recommendations.get(campaignId) ?? null);
  }

  formulaWeights(formulaVersionId: string): Promise<FormulaWeights | null> {
    return Promise.resolve(this.weights.get(formulaVersionId) ?? null);
  }

  creativeFacts(creativeIds: readonly string[]): Promise<Map<string, CreativeFacts>> {
    const facts = new Map<string, CreativeFacts>();
    for (const id of creativeIds) {
      const found = this.creatives.get(id);
      if (found !== undefined) facts.set(id, found);
    }
    return Promise.resolve(facts);
  }
}
