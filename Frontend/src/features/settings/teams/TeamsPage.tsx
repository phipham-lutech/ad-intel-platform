import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { useTeams } from "../access/queries";
import { QueryBoundary } from "../access/QueryBoundary";
import { SettingsPane } from "../connections/form-kit";

import { TeamArea } from "./TeamArea";
import { TeamEditor } from "./TeamEditor";
import { UnassignedPeople } from "./UnassignedPeople";

import type { Schemas } from "../../../api/client";

type Team = Schemas["Team"];
type Editing = { kind: "new" } | { kind: "edit"; team: Team };

export function TeamsPage() {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const teams = useTeams();
  const [editing, setEditing] = useState<Editing | null>(null);
  const canManage = access.holds("teams.manage") && access.isAdmin;
  const edited = editing?.kind === "edit" ? editing.team : null;
  const close = (): void => {
    setEditing(null);
  };

  return (
    <SettingsPane
      section="teams"
      readOnlyNote={access.ready && !canManage}
      actions={
        canManage ? (
          <Button
            className="max-sm:w-full"
            onClick={() => {
              setEditing({ kind: "new" });
            }}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t("teams.add")}
          </Button>
        ) : undefined
      }
    >
      <QueryBoundary query={teams} rows={6}>
        {(loaded) =>
          loaded.length === 0 ? (
            <EmptyState
              title={access.isAdmin ? t("teams.empty") : t("teams.emptyLed")}
              description={canManage ? t("teams.emptyHint") : undefined}
            />
          ) : (
            <div className="flex min-w-0 flex-col gap-4">
              {loaded.map((team) => (
                <TeamArea
                  key={team.id}
                  team={team}
                  onEdit={
                    canManage
                      ? () => {
                          setEditing({ kind: "edit", team });
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          )
        }
      </QueryBoundary>
      {canManage && access.holds("users.view") ? <UnassignedPeople /> : null}
      <Drawer
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={edited === null ? t("teams.newTeam") : t("teams.editTitle", { name: edited.name })}
      >
        {editing === null ? null : (
          <TeamEditor
            key={edited === null ? "new" : edited.id}
            team={edited}
            teams={teams.data ?? []}
            onSaved={close}
            onDeleted={close}
          />
        )}
      </Drawer>
    </SettingsPane>
  );
}
