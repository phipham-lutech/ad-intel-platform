import { useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { UserAvatar } from "../../account/UserAvatar";
import { FieldGroup, TextField } from "../access/fields";

import type { Schemas } from "../../../api/client";

type Person = Schemas["TeamPerson"];

const SEARCH_FROM = 8;

function PersonText({ person, note }: { person: Person; note?: string | undefined }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate font-semibold">{person.display_name}</span>
      <span className="truncate text-label font-normal text-foreground-muted">
        {person.email}
        {note === undefined ? null : ` · ${note}`}
      </span>
    </span>
  );
}

interface PeoplePickerProps {
  list: string;
  legend: string;
  hint: string;
  empty: string;
  people: readonly Person[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  lockedNote?: ((id: string) => string | undefined) | undefined;
  disabled?: boolean | undefined;
}

export function PeoplePicker({
  list,
  legend,
  hint,
  empty,
  people,
  selected,
  onToggle,
  lockedNote,
  disabled = false,
}: PeoplePickerProps) {
  const { t } = useTranslation("settingsAccess");
  const [search, setSearch] = useState("");
  const [pinned] = useState(selected);
  const needle = search.trim().toLowerCase();
  const shown = people
    .filter((person) => `${person.display_name} ${person.email}`.toLowerCase().includes(needle))
    .sort((left, right) => Number(pinned.has(right.id)) - Number(pinned.has(left.id)));

  return (
    <FieldGroup legend={legend}>
      <p className="text-label font-normal text-foreground-muted">{hint}</p>
      {people.length >= SEARCH_FROM ? (
        <TextField label={t("teams.search", { list })} value={search} onChange={setSearch} />
      ) : null}
      {people.length === 0 || shown.length === 0 ? (
        <p className="py-2 text-table text-foreground-muted">{people.length === 0 ? empty : t("teams.searchEmpty")}</p>
      ) : (
        <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-control border border-border">
          {shown.map((person) => {
            const note = lockedNote?.(person.id);
            const locked = disabled || note !== undefined;
            return (
              <li key={person.id}>
                <label
                  className={cn(
                    "flex min-h-12 items-center gap-3 px-3 py-1.5 text-table",
                    locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-wash",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(person.id)}
                    disabled={locked}
                    onChange={() => {
                      onToggle(person.id);
                    }}
                    className="size-4 shrink-0 accent-primary"
                  />
                  <UserAvatar name={person.display_name} email={person.email} size="sm" />
                  <PersonText person={person} note={note} />
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </FieldGroup>
  );
}
