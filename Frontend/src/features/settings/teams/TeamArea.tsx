import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { UserAvatar } from "../../account/UserAvatar";

import type { Schemas } from "../../../api/client";
import type { ReactNode } from "react";

type Person = Schemas["TeamPerson"];

export function PeopleTiles({ people, noteOf }: { people: readonly Person[]; noteOf?: (id: string) => ReactNode }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {people.map((person) => (
        <li
          key={person.id}
          className={cn(
            "flex w-max max-w-[min(420px,100%)] min-w-[min(240px,100%)] items-center gap-3 rounded-control bg-surface",
            "px-3 py-2.5 max-sm:w-full max-sm:max-w-full",
          )}
        >
          <UserAvatar name={person.display_name} email={person.email} size="md" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span title={person.display_name} className="truncate text-table font-semibold">
              {person.display_name}
            </span>
            <span title={person.email} className="truncate text-label font-normal text-foreground-muted">
              {person.email}
            </span>
          </span>
          {noteOf?.(person.id)}
        </li>
      ))}
    </ul>
  );
}

function PeopleColumn({ label, people, empty }: { label: string; people: readonly Person[]; empty: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h4 className="text-left text-label tabular-nums font-semibold text-foreground-muted">{label}</h4>
      {people.length === 0 ? (
        <p className="flex min-h-[54px] items-center rounded-control border border-dashed border-border-strong px-3 text-table font-normal text-foreground-muted">
          {empty}
        </p>
      ) : (
        <PeopleTiles people={people} />
      )}
    </div>
  );
}

interface TeamAreaProps {
  team: Schemas["Team"];
  onEdit?: (() => void) | undefined;
}

export function TeamArea({ team, onEdit }: TeamAreaProps) {
  const { t } = useTranslation("settingsAccess");
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-panel bg-wash px-4 pt-4 pb-5 sm:px-5">
      <header className="mb-3 flex min-h-9 items-center gap-3">
        <h3 id={titleId} className="min-w-0 flex-1 truncate text-section">
          {team.name}
        </h3>
        {onEdit === undefined ? null : (
          <Button variant="secondary" size="sm" aria-label={t("teams.editAria", { name: team.name })} onClick={onEdit}>
            {t("teams.edit")}
          </Button>
        )}
      </header>
      <div className="grid gap-x-5 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <PeopleColumn
          label={t("teams.leaderCount", { count: team.leaders.length })}
          people={team.leaders}
          empty={t("teams.noLeader")}
        />
        <PeopleColumn
          label={t("teams.memberCount", { count: team.members.length })}
          people={team.members}
          empty={t("teams.noMember")}
        />
      </div>
    </section>
  );
}
