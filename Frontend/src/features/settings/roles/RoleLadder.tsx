import { ShieldCheck, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";

import type { Schemas } from "../../../api/client";

type Role = Schemas["Role"];

const RUNG: Record<Role["level"], string> = {
  member: "bg-primary-soft text-foreground xl:min-h-[152px]",
  leader: "bg-logo-light text-foreground xl:min-h-[178px]",
  branch: "bg-logo-deep text-primary-foreground xl:min-h-[204px]",
  system: "bg-primary-soft-fg text-primary-foreground xl:min-h-[230px]",
};
const ORDER: readonly Role["level"][] = ["member", "leader", "branch", "system"];

export const byLevel = (left: Role, right: Role): number => ORDER.indexOf(left.level) - ORDER.indexOf(right.level);

interface RoleLadderProps {
  roles: readonly Role[];
  onSelect: (role: Role) => void;
}

export function RoleLadder({ roles, onSelect }: RoleLadderProps) {
  const { t } = useTranslation("settingsAccess");
  return (
    <ul className="grid gap-1.5 xl:items-end sm:grid-cols-2 xl:grid-cols-4" aria-label={t("roles.ladder")}>
      {[...roles].sort(byLevel).map((role) => (
        <li key={role.id} className="min-w-0">
          <button
            type="button"
            data-role-edit={role.id}
            onClick={() => {
              onSelect(role);
            }}
            className={cn(
              "flex h-full w-full cursor-pointer flex-col gap-1 rounded-panel px-[18px] pt-4 pb-[18px] text-left",
              "hover:outline-3 hover:outline-offset-2 hover:outline-sun",
              RUNG[role.level],
            )}
          >
            <span className="text-[17px] leading-6 font-bold">{role.name}</span>
            <span className="text-table font-normal">{t(`roles.descriptions.${role.level}`)}</span>
            <span className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-table font-semibold">
              <span className="num inline-flex items-center gap-1.5">
                <Users aria-hidden="true" className="size-4" />
                {t("roles.userCount", { count: role.user_count })}
              </span>
              <span className="num">{t("roles.permissionCount", { count: role.permissions.length })}</span>
              {role.require_2fa ? (
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck aria-hidden="true" className="size-4" />
                  {t("roles.twoFactorNote")}
                </span>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
