import { useTranslation } from "react-i18next";

import { Panel } from "../../../components/Panel";
import { useUserLookup } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { RoleSteps } from "../access/RoleSteps";

import { PeopleTiles } from "./TeamArea";

import type { Schemas } from "../../../api/client";

const needsTeam = (user: Schemas["User"]): boolean =>
  user.teams.length === 0 &&
  user.status !== "disabled" &&
  (user.role_level === "leader" || user.role_level === "member");

const LEVEL_NAME = { leader: "teams.leaderRole", member: "teams.memberRole" } as const;

export function UnassignedPeople() {
  const { t } = useTranslation("settingsAccess");
  const users = useUserLookup();
  if (users.data?.some(needsTeam) === false) return null;
  return (
    <Panel title={t("teams.unassigned")} headingLevel={3}>
      <QueryBoundary query={users} rows={2}>
        {(loaded) => {
          const people = loaded.filter(needsTeam);
          return (
            <div className="flex flex-col gap-3">
              <p className="text-table font-normal text-foreground-muted">{t("teams.unassignedHint")}</p>
              <div className="rounded-panel bg-wash p-4 sm:p-5">
                <PeopleTiles
                  people={people}
                  noteOf={(id) => {
                    const level = people.find((person) => person.id === id)?.role_level;
                    return level === "leader" || level === "member" ? (
                      <RoleSteps name={t(LEVEL_NAME[level])} level={level} className="shrink-0 text-label" />
                    ) : null;
                  }}
                />
              </div>
            </div>
          );
        }}
      </QueryBoundary>
    </Panel>
  );
}
