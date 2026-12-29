import { useAccess } from "../../../app/permissions";

// Mirrors the server rule: nobody hands out a permission they do not hold, but may put back one that was there.
export const usePermissionLock = (before: ReadonlySet<string>): ((key: string) => boolean) => {
  const access = useAccess();
  return (key) => !access.isSystemAdmin && !access.holds(key) && !before.has(key);
};
