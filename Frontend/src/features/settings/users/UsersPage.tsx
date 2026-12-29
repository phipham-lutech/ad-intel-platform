import { Lock, Plus, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { DataTable } from "../../../components/DataTable";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { UserAvatar } from "../../account/UserAvatar";
import { Badge } from "../access/fields";
import { formatDateTime } from "../access/format";
import { PAGE_SIZE, useRoles, useUsers } from "../access/queries";
import { RoleSteps } from "../access/RoleSteps";
import { useDebounced } from "../access/useDebounced";
import { useCursorPager } from "../access/usePager";
import { SettingsPane } from "../connections/form-kit";

import { CreateUserDrawer } from "./CreateUserDrawer";
import { UserEditor } from "./UserEditor";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type User = Schemas["User"];

const SEARCH_DELAY_MS = 250;

export function UsersPage() {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const pager = useCursorPager(q);
  const users = useUsers(q, pager.cursor);
  const roles = useRoles();
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<User | null>(null);

  const roleNames = new Map((roles.data ?? []).map((role) => [role.id, role.name]));
  const roleLabel = (user: User): string => user.role_ids.map((id) => roleNames.get(id) ?? id).join(", ");
  const items = users.data?.items ?? [];
  const status = users.isPending || roles.isPending ? "loading" : users.isError || roles.isError ? "error" : "ready";

  const columns: DataTableColumn<User>[] = [
    {
      id: "user",
      header: t("users.col.user"),
      grow: true,
      cell: (user) => (
        <span className="flex min-w-0 items-center gap-3 py-2">
          <UserAvatar name={user.display_name} email={user.email} size="md" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-semibold">{user.display_name}</span>
            <span className="truncate text-label font-normal text-foreground-muted">{user.email}</span>
          </span>
        </span>
      ),
    },
    {
      id: "roles",
      header: t("users.col.roles"),
      cell: (user) => <RoleSteps name={roleLabel(user)} level={user.role_level} />,
    },
    {
      id: "teams",
      header: t("users.col.teams"),
      cell: (user) =>
        user.teams.length > 0 ? (
          user.teams.map((team) => team.name).join(", ")
        ) : user.role_level === "leader" || user.role_level === "member" ? (
          <span className="text-foreground-muted">{t("users.noTeam")}</span>
        ) : (
          "—"
        ),
    },
    {
      id: "scope",
      header: t("users.col.scope"),
      cell: (user) =>
        user.role_level === "system" || user.app_scope.all
          ? t("users.scopeAll")
          : t("users.scopeCount", { count: user.app_scope.app_ids.length }),
    },
    {
      id: "twoFactor",
      header: t("users.col.twoFactor"),
      cell: (user) => (user.two_factor_enabled ? t("users.twoFactorOn") : t("users.twoFactorOff")),
    },
    {
      id: "status",
      header: t("users.col.status"),
      cell: (user) =>
        user.status === "locked" ? (
          <Badge tone="warning">
            <Lock aria-hidden="true" className="size-3" />
            {t("users.status.locked")}
          </Badge>
        ) : (
          <span className={user.status === "disabled" ? "text-foreground-muted" : undefined}>
            {t(`users.status.${user.status}`)}
          </span>
        ),
    },
    {
      id: "lastLogin",
      header: t("users.col.lastLogin"),
      align: "right",
      cell: (user) => (user.last_login_at === null ? t("users.neverLoggedIn") : formatDateTime(user.last_login_at)),
    },
  ];

  const rangeFrom = pager.pageIndex * PAGE_SIZE + 1;

  return (
    <SettingsPane
      section="users"
      actions={
        <>
          <label className="relative block max-sm:w-full">
            <span className="sr-only">{t("action.search")}</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-foreground-subtle"
            />
            <input
              type="search"
              value={search}
              placeholder={t("action.search")}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
              className={cn(
                "h-control w-64 max-w-full rounded-control border border-border-strong bg-surface pr-3 pl-9 text-table max-sm:w-full",
                "placeholder:text-foreground-subtle hover:border-border-hover",
              )}
            />
          </label>
          {access.holds("users.create") && access.isAdmin ? (
            <Button
              className="max-sm:w-full"
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden="true" className="size-4" />
              {t("users.add")}
            </Button>
          ) : null}
        </>
      }
    >
      <DataTable
        caption={t("users.caption")}
        columns={columns}
        rows={items}
        getRowId={(user) => user.id}
        rowLabel={(user) => user.display_name}
        status={status}
        onRowClick={setSelected}
        onRetry={() => {
          if (users.isError) void users.refetch();
          if (roles.isError) void roles.refetch();
        }}
        emptyState={<EmptyState title={q === "" ? t("users.empty") : t("users.emptySearch")} />}
        pagination={
          items.length === 0 && !pager.hasPrevious
            ? undefined
            : {
                from: items.length === 0 ? 0 : rangeFrom,
                to: rangeFrom + items.length - 1,
                hasPrevious: pager.hasPrevious,
                hasNext: users.data?.next_cursor != null,
                onPrevious: pager.goPrevious,
                onNext: () => {
                  const next = users.data?.next_cursor;
                  if (next != null) pager.goNext(next);
                },
              }
        }
      />
      <CreateUserDrawer open={creating} onOpenChange={setCreating} />
      <Drawer
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={selected === null ? "" : t("users.editTitle", { name: selected.display_name })}
        subheader={
          selected === null ? null : (
            <div className="flex min-w-0 items-center gap-3">
              <UserAvatar name={selected.display_name} email={selected.email} size="lg" />
              <div className="flex min-w-0 flex-col gap-1 text-table font-normal">
                <span className="truncate text-foreground-muted">{selected.email}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                  <RoleSteps name={roleLabel(selected)} level={selected.role_level} />
                  {selected.teams.length === 0 ? null : (
                    <span className="truncate text-foreground-muted">
                      {t("users.inTeam", { teams: selected.teams.map((team) => team.name).join(", ") })}
                    </span>
                  )}
                </span>
              </div>
            </div>
          )
        }
        size="wide"
      >
        {selected === null ? null : (
          <UserEditor
            key={selected.id}
            user={selected}
            onUserChange={setSelected}
            onDeleted={() => {
              setSelected(null);
            }}
          />
        )}
      </Drawer>
    </SettingsPane>
  );
}
