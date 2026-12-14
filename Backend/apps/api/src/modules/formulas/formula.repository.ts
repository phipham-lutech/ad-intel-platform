import type { ThresholdKey, WeightKey } from "./formulas.schemas";
import type { AppScope } from "../iam/rbac/app-scope";

export const FORMULA_REPOSITORY = Symbol("FORMULA_REPOSITORY");

export type FormulaStatus = "draft" | "active" | "retired";
export type FormulaOs = "android" | "ios";

export interface FormulaRecord {
  readonly id: string;
  readonly appId: string;
  readonly os: FormulaOs;
  readonly weights: Readonly<Record<WeightKey, string>>;
  // Only the keys the stored row holds; the service fills the rest with the Evaluation defaults.
  readonly thresholds: Readonly<Partial<Record<ThresholdKey, string>>>;
  readonly status: FormulaStatus;
  readonly createdBy: string | null;
  readonly activatedAt: Date | null;
}

export interface FormulaWrite {
  readonly appId: string;
  readonly os: FormulaOs;
  readonly weights: Readonly<Record<WeightKey, string>>;
  readonly thresholds: Readonly<Record<ThresholdKey, string>>;
  readonly createdBy: string;
}

// One transaction around the Formula Versions of an App. lockApp serializes two activations for the same App, so the
// one-active-per-App-and-OS index never turns a race into a server error.
export interface FormulaTransaction {
  lockApp(appId: string): Promise<void>;
  lockFormula(id: string): Promise<FormulaRecord | null>;
  retireActive(appId: string, os: FormulaOs): Promise<void>;
  activate(id: string): Promise<FormulaRecord>;
}

export interface FormulaRepository {
  list(scope: AppScope): Promise<FormulaRecord[]>;
  appOs(appId: string): Promise<FormulaOs | null>;
  createDraft(write: FormulaWrite): Promise<FormulaRecord>;
  transaction<T>(work: (tx: FormulaTransaction) => Promise<T>): Promise<T>;
}
