import { matchAdjustTokens } from "@adintel/platform-clients";

import type { AdjustAppListing, AdjustCampaignInstalls, UnmappedApp } from "@adintel/platform-clients";

// Campaign IDs prove a token when enough Campaigns and installs agree, and nearly all of them, seen from the App and
// from the token, point at each other. Anything less is only a suggestion.
const MIN_CAMPAIGNS = 3;
const MIN_INSTALLS = 100;
const MIN_SHARE = 0.9;
// A token that mostly serves another App is no suggestion for this one.
const MIN_SUGGESTED_SHARE = 0.5;
const MAX_CANDIDATES = 5;

export interface AdjustTokenEvidence {
  readonly appToken: string;
  readonly sameStoreId: boolean;
  readonly campaigns: number;
  readonly installs: number;
}

export interface FoundAdjustToken extends AdjustTokenEvidence {
  readonly appId: string;
}

export interface UnresolvedApp {
  readonly appId: string;
  readonly candidates: readonly AdjustTokenEvidence[];
}

export interface AdjustTokenSearch {
  readonly apps: readonly UnmappedApp[];
  readonly listings: readonly AdjustAppListing[];
  readonly held: ReadonlySet<string>;
  readonly installs: readonly AdjustCampaignInstalls[];
  // Campaign ID on the ad platform to our App, for the Campaigns in `installs` that have one.
  readonly campaignApps: ReadonlyMap<string, string>;
}

export interface AdjustTokenFindings {
  readonly found: readonly FoundAdjustToken[];
  readonly unresolved: readonly UnresolvedApp[];
}

interface Tally {
  campaigns: number;
  installs: number;
}

const NOTHING: Readonly<Tally> = { campaigns: 0, installs: 0 };

class CampaignEvidence {
  private readonly byToken = new Map<string, Map<string, Tally>>();
  private readonly installsOfApp = new Map<string, number>();
  private readonly installsOfToken = new Map<string, number>();

  constructor({ installs, campaignApps }: AdjustTokenSearch) {
    for (const row of installs) {
      const appId = campaignApps.get(row.campaign_id_network);
      const count = Number(row.installs ?? 0);
      if (appId === undefined || count <= 0) continue;
      const apps = this.byToken.get(row.app_token) ?? new Map<string, Tally>();
      const tally = apps.get(appId) ?? { ...NOTHING };
      tally.campaigns += 1;
      tally.installs += count;
      apps.set(appId, tally);
      this.byToken.set(row.app_token, apps);
      this.installsOfApp.set(appId, (this.installsOfApp.get(appId) ?? 0) + count);
      this.installsOfToken.set(row.app_token, (this.installsOfToken.get(row.app_token) ?? 0) + count);
    }
  }

  of(appId: string, appToken: string): Readonly<Tally> {
    return this.byToken.get(appToken)?.get(appId) ?? NOTHING;
  }

  // Tokens whose installs come mostly from Campaigns of this App.
  tokensFor(appId: string): string[] {
    return [...this.byToken.keys()].filter((token) => this.servesApp(appId, token, MIN_SUGGESTED_SHARE));
  }

  isClear(appId: string, appToken: string): boolean {
    const { campaigns, installs } = this.of(appId, appToken);
    return (
      campaigns >= MIN_CAMPAIGNS &&
      installs >= MIN_INSTALLS &&
      this.servesApp(appId, appToken, MIN_SHARE) &&
      installs >= MIN_SHARE * (this.installsOfApp.get(appId) ?? 0)
    );
  }

  // At least this share of the token's installs came from Campaigns of the App.
  private servesApp(appId: string, appToken: string, share: number): boolean {
    const { installs } = this.of(appId, appToken);
    return installs > 0 && installs >= share * (this.installsOfToken.get(appToken) ?? 0);
  }
}

// Store ID and OS first, exactly like the workers; then the Campaign IDs Adjust counted installs for, which also work
// when the store is set up wrongly in Adjust. When Adjust apps share the Store ID, the Campaigns only choose among
// them.
export function findAdjustTokens(search: AdjustTokenSearch): AdjustTokenFindings {
  const byStore = matchAdjustTokens(search.apps, search.listings, search.held);
  const evidence = new CampaignEvidence(search);
  const describe = (appId: string, appToken: string, sameStoreId: boolean): AdjustTokenEvidence => ({
    appToken,
    sameStoreId,
    ...evidence.of(appId, appToken),
  });
  const found: FoundAdjustToken[] = byStore.matched.map(({ appId, appToken }) => ({
    appId,
    ...describe(appId, appToken, true),
  }));
  const taken = new Set([...search.held, ...found.map((match) => match.appToken)]);

  const open = [...byStore.ambiguous, ...byStore.missing.map((appId) => ({ appId, appTokens: [] as string[] }))];
  const undecided = open.filter(({ appId, appTokens }) => {
    const choices = appTokens.length > 0 ? appTokens : evidence.tokensFor(appId);
    const clear = choices.find((token) => !taken.has(token) && evidence.isClear(appId, token));
    if (clear === undefined) return true;
    found.push({ appId, ...describe(appId, clear, appTokens.includes(clear)) });
    taken.add(clear);
    return false;
  });

  const unresolved = undecided.map(({ appId, appTokens }) => ({
    appId,
    candidates: [...new Set([...appTokens, ...evidence.tokensFor(appId)])]
      .filter((token) => !taken.has(token))
      .map((token) => describe(appId, token, appTokens.includes(token)))
      .sort((a, b) => b.installs - a.installs || Number(b.sameStoreId) - Number(a.sameStoreId))
      .slice(0, MAX_CANDIDATES),
  }));
  return { found, unresolved };
}
