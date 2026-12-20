import type { ThresholdKey, WeightKey } from "./formulas.schemas";
import type { AppScope } from "../iam/rbac/app-scope";

export const FORMULA_REPOSITORY = Symbol("FORMULA_REPOSITORY");

export type FormulaStatus = "draft" | "active" | "retired";
export type FormulaOs = "android" | "ios";

export interface FormulaRecord {
  readonly id: string;
  // Null for the default of an OS: it applies to every App of that OS that has no version of its own.
  readonly appId: string | null;
  readonly os: FormulaOs;
  readonly weights: Readonly<Record<WeightKey, string>>;
  // Only the keys the stored row holds; the service fills the rest with the Evaluation defaults.
  readonly thresholds: Readonly<Partial<Record<ThresholdKey, string>>>;
  readonly status: FormulaStatus;
  readonly createdBy: string | null;
  readonly activatedAt: Date | null;
}

export interface FormulaWrite {
  readonly appId: string | null;
  readonly os: FormulaOs;
  readonly weights: Readonly<Record<WeightKey, string>>;
  readonly thresholds: Readonly<Record<ThresholdKey, string>>;
  readonly createdBy: string;
}

// One transaction around the Formula Versions of an App, or of the default of an OS when appId is null. lockScope
// serializes two activations for the same App (or the same OS default), so the one-active-per-scope indexes never turn
// a race into a server error.
export interface FormulaTransaction {
  lockScope(appId: string | null, os: FormulaOs): Promise<void>;
  lockFormula(id: string): Promise<FormulaRecord | null>;
  retireActive(appId: string | null, os: FormulaOs): Promise<void>;
  activate(id: string): Promise<FormulaRecord>;
}

export interface FormulaRepository {
  list(scope: AppScope): Promise<FormulaRecord[]>;
  appOs(appId: string): Promise<FormulaOs | null>;
  createDraft(write: FormulaWrite): Promise<FormulaRecord>;
  transaction<T>(work: (tx: FormulaTransaction) => Promise<T>): Promise<T>;
}
