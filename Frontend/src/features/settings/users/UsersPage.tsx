import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { Button } from "../../../components/Button";
import { cn } from "../../../components/cn";
import { DataTable } from "../../../components/DataTable";
import { Drawer } from "../../../components/Drawer";
import { EmptyState } from "../../../components/EmptyState";
import { Panel } from "../../../components/Panel";
import { Badge } from "../access/fields";
import { formatDateTime } from "../access/format";
import { PAGE_SIZE, useRoles, useUsers } from "../access/queries";
import { useDebounced } from "../access/useDebounced";
import { useCursorPager } from "../access/usePager";

import { CreateUserDrawer } from "./CreateUserDrawer";
import { UserEditor } from "./UserEditor";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type User = Schemas["User"];

const STATUS_TONE = { active: "success", disabled: "neutral", locked: "warning" } as const;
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
  const items = users.data?.items ?? [];
  const status = users.isPending || roles.isPending ? "loading" : users.isError || roles.isError ? "error" : "ready";

  const columns: DataTableColumn<User>[] = [
    {
      id: "user",
      header: t("users.col.user"),
      grow: true,
      cell: (user) => (
        <span className="flex min-w-0 flex-col py-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate font-medium">{user.display_name}</span>
            {user.is_super_admin ? <Badge tone="primary">{t("users.superAdmin")}</Badge> : null}
          </span>
          <span className="truncate text-caption text-foreground-muted">{user.email}</span>
        </span>
      ),
    },
    {
      id: "roles",
      header: t("users.col.roles"),
      cell: (user) => user.role_ids.map((id) => roleNames.get(id) ?? id).join(", "),
    },
    {
      id: "status",
      header: t("users.col.status"),
      cell: (user) => <Badge tone={STATUS_TONE[user.status]}>{t(`users.status.${user.status}`)}</Badge>,
    },
    {
      id: "twoFactor",
      header: t("users.col.twoFactor"),
      cell: (user) => (user.two_factor_enabled ? t("users.twoFactorOn") : t("users.twoFactorOff")),
    },
    {
      id: "scope",
      header: t("users.col.scope"),
      cell: (user) =>
        user.is_super_admin || user.app_scope.all
          ? t("users.scopeAll")
          : t("users.scopeCount", { count: user.app_scope.app_ids.length }),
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
    <Panel
      title={t("users.caption")}
      actions={
        <>
          <label className="relative block">
            <span className="sr-only">{t("action.search")}</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-subtle"
            />
            <input
              type="search"
              value={search}
              placeholder={t("action.search")}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
              className={cn(
                "h-8 w-56 max-w-full rounded-control border border-border-strong bg-surface pr-2.5 pl-8 text-table",
                "placeholder:text-foreground-subtle hover:border-foreground-subtle",
              )}
            />
          </label>
          {access.holds("users.create") ? (
            <Button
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
      bodyClassName="p-0"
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
    </Panel>
  );
}
