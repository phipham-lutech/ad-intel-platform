import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { formatDateTime } from "../access/format";

import { diffRecords } from "./diff";

import type { Schemas } from "../../../api/client";

export function AuditDetail({ entry }: { entry: Schemas["AuditEntry"] }) {
  const { t } = useTranslation("settingsAccess");
  const rows = diffRecords(entry.before, entry.after);
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-table">
        <dt className="text-foreground-muted">{t("audit.col.time")}</dt>
        <dd className="num !text-left">{formatDateTime(entry.created_at)}</dd>
        <dt className="text-foreground-muted">{t("audit.col.actor")}</dt>
        <dd>{entry.actor_email ?? t("audit.system")}</dd>
        <dt className="text-foreground-muted">{t("audit.col.permission")}</dt>
        <dd className="font-mono text-label">{entry.permission}</dd>
        <dt className="text-foreground-muted">{t("audit.col.action")}</dt>
        <dd className="font-mono text-label break-all">{entry.action}</dd>
        <dt className="text-foreground-muted">{t("audit.col.target")}</dt>
        <dd className="font-mono text-label break-all">{entry.target_id ?? t("audit.noValue")}</dd>
      </dl>
      <section aria-label={t("audit.diff")}>
        <h3 className="mb-2 text-label text-foreground-muted">{t("audit.diff")}</h3>
        {rows.length === 0 ? (
          <p className="text-table text-foreground-muted">{t("audit.noChanges")}</p>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-table">
            <thead>
              <tr>
                <th scope="col" className="h-8 bg-surface-muted px-2.5 text-left text-label text-foreground-muted">
                  {t("audit.diffKey")}
                </th>
                <th scope="col" className="h-8 bg-surface-muted px-2.5 text-left text-label text-foreground-muted">
                  {t("audit.before")}
                </th>
                <th scope="col" className="h-8 bg-surface-muted px-2.5 text-left text-label text-foreground-muted">
                  {t("audit.after")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="border-b border-border px-2.5 py-1.5 text-left align-top font-medium">
                    {row.key}
                  </th>
                  <td
                    className={cn(
                      "border-b border-border bg-destructive-soft px-2.5",
                      "py-1.5 align-top font-mono text-label break-all",
                    )}
                  >
                    {row.before ?? t("audit.noValue")}
                  </td>
                  <td
                    className={cn(
                      "border-b border-border bg-success-soft px-2.5",
                      "py-1.5 align-top font-mono text-label break-all",
                    )}
                  >
                    {row.after ?? t("audit.noValue")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
