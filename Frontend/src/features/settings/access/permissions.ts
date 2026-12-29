import type { Schemas } from "../../../api/client";

export type PermissionEntry = Schemas["PermissionEntry"];
export type CellState = "on" | "off" | "grant" | "revoke";

export interface Overrides {
  grant: string[];
  revoke: string[];
}

export interface MatrixFeature {
  feature: string;
  entries: Map<string, PermissionEntry>;
}

export interface MatrixModel {
  actions: string[];
  features: MatrixFeature[];
}

// These have a column of their own; an action that only one or two features have goes into the shared last column.
export const COMMON_ACTIONS: readonly string[] = ["view", "create", "update", "delete", "manage"];

export const buildMatrix = (catalog: readonly PermissionEntry[]): MatrixModel => {
  const seen: string[] = [];
  const features = new Map<string, MatrixFeature>();
  for (const entry of catalog) {
    if (!seen.includes(entry.action)) seen.push(entry.action);
    let row = features.get(entry.feature);
    if (row === undefined) {
      row = { feature: entry.feature, entries: new Map() };
      features.set(entry.feature, row);
    }
    row.entries.set(entry.action, entry);
  }
  const common = COMMON_ACTIONS.filter((action) => seen.includes(action));
  const actions = [...common, ...seen.filter((action) => !common.includes(action))];
  return { actions, features: [...features.values()] };
};

export const baseFromRoles = (roles: readonly Schemas["Role"][], roleIds: readonly string[]): Set<string> => {
  const base = new Set<string>();
  for (const role of roles) {
    if (roleIds.includes(role.id)) for (const key of role.permissions) base.add(key);
  }
  return base;
};

export const effectivePermissions = (base: ReadonlySet<string>, overrides: Overrides): Set<string> => {
  const effective = new Set([...base, ...overrides.grant]);
  for (const key of overrides.revoke) effective.delete(key);
  return effective;
};

export const cellStateFor = (key: string, base: ReadonlySet<string>, overrides: Overrides): CellState => {
  if (overrides.revoke.includes(key)) return "revoke";
  if (overrides.grant.includes(key)) return "grant";
  return base.has(key) ? "on" : "off";
};

export const toggleOverride = (key: string, base: ReadonlySet<string>, overrides: Overrides): Overrides => {
  const touched = overrides.grant.includes(key) || overrides.revoke.includes(key);
  const grant = overrides.grant.filter((item) => item !== key);
  const revoke = overrides.revoke.filter((item) => item !== key);
  if (touched) return { grant, revoke };
  return base.has(key) ? { grant, revoke: [...revoke, key] } : { grant: [...grant, key], revoke };
};

export const isOn = (state: CellState): boolean => state === "on" || state === "grant";

// Leaves a key that is already in the wanted state alone, so an override that matches the Role is not lost.
export const setOverrides = (
  keys: readonly string[],
  on: boolean,
  base: ReadonlySet<string>,
  overrides: Overrides,
): Overrides => {
  const changed = new Set(keys.filter((key) => isOn(cellStateFor(key, base, overrides)) !== on));
  const untouched = (key: string): boolean => !changed.has(key);
  return {
    grant: [...overrides.grant.filter(untouched), ...(on ? [...changed].filter((key) => !base.has(key)) : [])],
    revoke: [...overrides.revoke.filter(untouched), ...(on ? [] : [...changed].filter((key) => base.has(key)))],
  };
};

export const setInSet = (keys: readonly string[], on: boolean, current: ReadonlySet<string>): Set<string> => {
  const next = new Set(current);
  for (const key of keys) {
    if (on) next.add(key);
    else next.delete(key);
  }
  return next;
};

export const toggleInSet = (key: string, current: ReadonlySet<string>): Set<string> => {
  const next = new Set(current);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};

const sameList = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && [...left].sort().join("\n") === [...right].sort().join("\n");

export const sameOverrides = (left: Overrides, right: Overrides): boolean =>
  sameList(left.grant, right.grant) && sameList(left.revoke, right.revoke);

export const sameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>): boolean =>
  sameList([...left], [...right]);

export const overrideCount = (overrides: Overrides): number => overrides.grant.length + overrides.revoke.length;

const keyStates = (overrides: Overrides): Map<string, "grant" | "revoke"> =>
  new Map([
    ...overrides.grant.map((key) => [key, "grant"] as const),
    ...overrides.revoke.map((key) => [key, "revoke"] as const),
  ]);

export const changedOverrideCount = (draft: Overrides, saved: Overrides): number => {
  const before = keyStates(saved);
  const after = keyStates(draft);
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((key) => before.get(key) !== after.get(key)).length;
};
