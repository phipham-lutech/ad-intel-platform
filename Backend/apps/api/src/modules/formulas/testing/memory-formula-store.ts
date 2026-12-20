import { randomUUID } from "node:crypto";

import type { AppScope } from "../../iam/rbac/app-scope";
import type {
  FormulaOs,
  FormulaRecord,
  FormulaRepository,
  FormulaTransaction,
  FormulaWrite,
} from "../formula.repository";

export interface MemoryApp {
  id: string;
  name: string;
  os: FormulaOs;
}

export class MemoryFormulaStore {
  readonly apps = new Map<string, MemoryApp>();
  formulas: FormulaRecord[] = [];
  locks: string[] = [];

  addApp(name: string, os: FormulaOs = "android"): MemoryApp {
    const app = { id: randomUUID(), name, os };
    this.apps.set(app.id, app);
    return app;
  }

  addFormula(
    appId: string | null,
    os: FormulaOs,
    status: FormulaRecord["status"],
    overrides: Partial<FormulaRecord> = {},
  ) {
    const record: FormulaRecord = {
      id: randomUUID(),
      appId,
      os,
      weights: { rev: "0.35", acq: "0.20", conv: "0.15", ret: "0.10", stab: "0.10", trust: "0.10" },
      thresholds: {},
      status,
      createdBy: null,
      activatedAt: status === "draft" ? null : new Date("2026-12-01T00:00:00.000Z"),
      ...overrides,
    };
    this.formulas.push(record);
    return record;
  }

  readonly repository: FormulaRepository = {
    list: (scope) => Promise.resolve(this.list(scope)),
    appOs: (appId) => Promise.resolve(this.apps.get(appId)?.os ?? null),
    createDraft: (write) => Promise.resolve(this.createDraft(write)),
    transaction: (work) => this.transaction(work),
  };

  private list(scope: AppScope): FormulaRecord[] {
    return scope.filter(this.formulas, (formula) => formula.appId);
  }

  private createDraft(write: FormulaWrite): FormulaRecord {
    const record: FormulaRecord = {
      id: randomUUID(),
      appId: write.appId,
      os: write.os,
      weights: write.weights,
      thresholds: write.thresholds,
      status: "draft",
      createdBy: write.createdBy,
      activatedAt: null,
    };
    this.formulas.push(record);
    return record;
  }

  private async transaction<T>(work: (tx: FormulaTransaction) => Promise<T>): Promise<T> {
    const snapshot = [...this.formulas];
    const tx: FormulaTransaction = {
      lockScope: (appId, os) => {
        this.locks.push(appId ?? `default:${os}`);
        return Promise.resolve();
      },
      lockFormula: (id) => Promise.resolve(this.formulas.find((formula) => formula.id === id) ?? null),
      retireActive: (appId, os) => {
        this.formulas = this.formulas.map((formula) =>
          formula.appId === appId && formula.os === os && formula.status === "active"
            ? { ...formula, status: "retired" }
            : formula,
        );
        return Promise.resolve();
      },
      activate: (id) => {
        const index = this.formulas.findIndex((formula) => formula.id === id);
        const current = this.formulas[index];
        if (current === undefined) return Promise.reject(new Error("formula vanished"));
        const active: FormulaRecord = { ...current, status: "active", activatedAt: new Date() };
        this.formulas[index] = active;
        return Promise.resolve(active);
      },
    };
    try {
      return await work(tx);
    } catch (error) {
      this.formulas = snapshot;
      throw error;
    }
  }
}
