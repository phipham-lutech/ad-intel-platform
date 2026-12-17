import { useTranslation } from "react-i18next";

import { MetricCell } from "../display";

import { CountryLabel } from "./CountryLabel";
import { useFigureGroups } from "./figureColumns";
import { integer, perMille, shortDate } from "./figures";
import { GroupedTable } from "./GroupedTable";

import type { CountryReport, DailyReport, DailyRow } from "../api";

export function DailyTable({ report }: { report: DailyReport }) {
  const { t } = useTranslation("campaigns");
  const groups = useFigureGroups<DailyRow>({
    spend: (row) => ({ value: row.spend, pending: false }),
    install: [
      {
        id: "ipm",
        header: t("drawer.table.ipm"),
        cell: (row) => <MetricCell metric={row.ipm} format={perMille} reason={t("drawer.delivery.pendingInstalls")} />,
      },
    ],
    dn: [
      {
        id: "dn-age",
        header: t("drawer.table.age"),
        tip: t("drawer.table.ageTip"),
        cell: (row) => (row.dn_age === null ? "" : row.dn_age.toUpperCase()),
      },
    ],
  });
  const total: DailyRow = { date: "", ...report.totals };
  const rows = [...report.days].reverse();
  return (
    <GroupedTable
      caption={t("drawer.table.caption")}
      firstHeader={t("drawer.table.date")}
      firstCell={(row) => <span className="num">{shortDate(row.date)}</span>}
      totalLabel={t("drawer.table.total")}
      groups={groups}
      total={total}
      rows={rows}
      getRowId={(row) => row.date}
    />
  );
}

export function CountryTable({ report }: { report: CountryReport }) {
  const { t } = useTranslation("campaigns");
  const groups = useFigureGroups<CountryReport["rows"][number]>({
    spend: (row) => row.spend,
    install: [
      {
        id: "platform-installs",
        header: t("drawer.table.platformInstalls"),
        tip: t("drawer.delivery.platformInstallsTip"),
        cell: (row) => <MetricCell metric={row.platform_installs} format={integer} />,
      },
    ],
  });
  return (
    <GroupedTable
      caption={t("drawer.country.caption")}
      firstHeader={t("drawer.country.country")}
      firstCell={(row) => <CountryLabel code={row.country_code} />}
      totalLabel={t("drawer.table.total")}
      groups={groups}
      total={{ country_code: "", ...report.totals }}
      rows={report.rows}
      getRowId={(row) => row.country_code}
    />
  );
}
