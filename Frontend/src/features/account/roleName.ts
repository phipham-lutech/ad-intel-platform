// The session carries role codes; only the built-in ones have a fixed name.
const BUILT_IN: Readonly<Record<string, string>> = {
  system_admin: "System Admin",
  branch_admin: "Branch Admin",
  leader: "Leader",
  operator: "Operator",
};

export const roleName = (code: string): string => BUILT_IN[code] ?? code;
