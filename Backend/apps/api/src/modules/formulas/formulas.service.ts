import { Inject, Injectable } from "@nestjs/common";

import { FORMULA_REPOSITORY } from "./formula.repository";
import { formulaErrors } from "./formulas.errors";
import { COUNT_THRESHOLD_KEYS, parseFormulaDraft, THRESHOLD_DEFAULTS, THRESHOLD_KEYS } from "./formulas.schemas";
import { parseId } from "../connections/connections.schemas";
import { authErrors } from "../iam/auth/auth.errors";

import type { FormulaRecord, FormulaRepository } from "./formula.repository";
import type { AuditRecorder } from "../iam/audit/audit.context";
import type { AppScope } from "../iam/rbac/app-scope";

export interface FormulaView {
  id: string;
  app_id: string | null;
  os: "android" | "ios";
  weights: Record<string, string>;
  thresholds: Record<string, string | number>;
  status: "draft" | "active" | "retired";
  created_by: string | null;
  activated_at: string | null;
}

const PERMISSION = "formulas.manage";
const COUNT_KEYS: ReadonlySet<string> = new Set(COUNT_THRESHOLD_KEYS);

export function toFormulaView(record: FormulaRecord): FormulaView {
  const thresholds: Record<string, string | number> = {};
  for (const key of THRESHOLD_KEYS) {
    const value = record.thresholds[key] ?? THRESHOLD_DEFAULTS[key];
    thresholds[key] = COUNT_KEYS.has(key) ? Number(value) : value;
  }
  return {
    id: record.id,
    app_id: record.appId,
    os: record.os,
    weights: { ...record.weights },
    thresholds,
    status: record.status,
    created_by: record.createdBy,
    activated_at: record.activatedAt === null ? null : record.activatedAt.toISOString(),
  };
}

@Injectable()
export class FormulaService {
  constructor(@Inject(FORMULA_REPOSITORY) private readonly formulas: FormulaRepository) {}

  async list(scope: AppScope): Promise<{ items: FormulaView[] }> {
    return { items: (await this.formulas.list(scope)).map(toFormulaView) };
  }

  // A Formula Version is created as a draft and never edited: a change is a new version (FR-EVA-04).
  async createDraft(body: unknown, userId: string, scope: AppScope, audit: AuditRecorder): Promise<FormulaView> {
    const draft = parseFormulaDraft(body);
    // The default of an OS reaches every App, so only a caller whose App Scope covers every App may write it.
    if (!scope.allows(draft.appId)) throw formulaErrors.appNotFound();
    if (draft.appId !== null) {
      const appOs = await this.formulas.appOs(draft.appId);
      if (appOs === null) throw formulaErrors.appNotFound();
      if (appOs !== draft.os) throw authErrors.validation("os");
    }
    const created = toFormulaView(await this.formulas.createDraft({ ...draft, createdBy: userId }));
    audit({ permission: PERMISSION, entityId: created.id, before: null, after: created });
    return created;
  }

  // The active version of the App (or OS default) and OS is retired in the same transaction, so there is never two.
  async activate(id: string, scope: AppScope, audit: AuditRecorder): Promise<FormulaView> {
    const formulaId = parseId(id, "id");
    const { before, after } = await this.formulas.transaction(async (tx) => {
      const locked = await tx.lockFormula(formulaId);
      if (locked === null || !scope.allows(locked.appId)) throw formulaErrors.notFound();
      if (locked.status !== "draft") throw formulaErrors.notDraft(locked.status);
      await tx.lockScope(locked.appId, locked.os);
      await tx.retireActive(locked.appId, locked.os);
      return { before: locked, after: await tx.activate(formulaId) };
    });
    const view = toFormulaView(after);
    audit({ permission: PERMISSION, entityId: formulaId, before: toFormulaView(before), after: view });
    return view;
  }
}
