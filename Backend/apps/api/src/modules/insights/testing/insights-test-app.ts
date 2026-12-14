import { MemoryInsightRepository } from "./memory-insight-repository";
import { AUDIT_REPOSITORY } from "../../iam/audit/audit.types";
import { MemoryAuditRepository } from "../../iam/audit/testing/memory-audit-repository";
import { createRbacTestApp } from "../../iam/rbac/testing/rbac-test-app";
import { INSIGHT_REPOSITORY } from "../insights.repository";

import type { RbacTestApp } from "../../iam/rbac/testing/rbac-test-app";

export const APP_BJ = "3eb19f4b-6a5d-4c8e-8faa-4b5c6d7e8f90";
export const APP_SM = "7c6d5e4f-3a2b-4c1d-9e8f-0a1b2c3d4e5f";

export interface InsightsTestApp extends RbacTestApp {
  store: MemoryInsightRepository;
  audit: MemoryAuditRepository;
}

export async function createInsightsTestApp(): Promise<InsightsTestApp> {
  const store = new MemoryInsightRepository();
  const audit = new MemoryAuditRepository(
    () => new Date(),
    () => null,
  );
  const base = await createRbacTestApp({
    fullApp: true,
    configure: (builder) =>
      builder.overrideProvider(INSIGHT_REPOSITORY).useValue(store).overrideProvider(AUDIT_REPOSITORY).useValue(audit),
  });
  return { ...base, store, audit };
}
