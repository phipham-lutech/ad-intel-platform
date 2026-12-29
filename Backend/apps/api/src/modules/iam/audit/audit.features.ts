import { API_PREFIX } from "../../../openapi/api-prefix";

const UNKNOWN_FEATURE = "unknown";
const SKIPPED_SEGMENTS = new Set(["settings"]);
const PERMISSION = /^([a-z][a-z0-9_]{0,63})\.[a-z][a-z0-9_]*$/;

// Route segment to permission catalog feature (spec section 11), so Settings > Audit filters by the same names the
// permission matrix shows. A segment missing here is stored as itself with hyphens turned into underscores.
const ROUTE_FEATURES: Readonly<Record<string, string>> = {
  "ad-accounts": "connections",
  "adjust-mappings": "connections",
  "ai-purpose-settings": "connections",
  apps: "connections",
  credentials: "connections",
  "naming-conventions": "connections",
  "api-keys": "export_keys",
  auth: "security",
  security: "security",
  campaigns: "campaigns",
  creatives: "creatives",
  "data-health": "data_health",
  "anomaly-holds": "data_health",
  "formula-versions": "formulas",
  "fx-rates": "fx",
  insights: "insights",
  overview: "overview",
  roles: "roles",
  teams: "teams",
  users: "users",
  permissions: "users",
  audit: "audit",
};

function fromSegment(segment: string): string {
  return ROUTE_FEATURES[segment] ?? segment.replace(/-/g, "_");
}

export function featureOfRoute(pattern: string, permission: string | null): string {
  const declared = permission === null ? undefined : PERMISSION.exec(permission)?.[1];
  if (declared !== undefined) return declared;
  const path = pattern.startsWith(API_PREFIX) ? pattern.slice(API_PREFIX.length) : pattern;
  const segment = path.split("/").find((part) => part !== "" && !SKIPPED_SEGMENTS.has(part));
  return segment === undefined ? UNKNOWN_FEATURE : fromSegment(segment);
}

export function normalizeFeatureQuery(feature: string): string {
  return fromSegment(feature);
}
