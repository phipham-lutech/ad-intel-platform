import { useTranslation } from "react-i18next";

import { ageRank } from "./cohortAges";
import { CountryLabel } from "./CountryLabel";
import { useCountryName } from "./countryName";
import { rankCountries } from "./countryRank";
import { metricColumn, useFigureGroups } from "./figureColumns";
import { integer, perMille, shortDate } from "./figures";
import { usePlatformInstallsText } from "./platformInstalls";
import { FigureTable } from "./SortableFigureTable";

import type { CountryReport, DailyReport, DailyRow } from "../api";

export function DailyTable({ report }: { report: DailyReport }) {
  const { t } = useTranslation("campaigns");
  const groups = useFigureGroups<DailyRow>({
    spend: (row) => ({ value: row.spend, pending: false }),
    install: [
      metricColumn<DailyRow>({
        id: "ipm",
        header: t("drawer.table.ipm"),
        pick: (row) => row.ipm,
        format: perMille,
        priority: 8,
        reason: t("drawer.delivery.pendingInstalls"),
      }),
    ],
    dn: [
      {
        id: "dn-age",
        header: t("drawer.table.age"),
        tip: t("drawer.table.ageTip"),
        priority: 12,
        sortValue: (row) => ageRank(row.dn_age),
        cell: (row) => (row.dn_age === null ? "" : row.dn_age.toUpperCase()),
      },
    ],
  });
  return (
    <FigureTable
      key={`${report.from}-${report.to}`}
      caption={t("drawer.table.caption")}
      first={{
        header: t("drawer.table.date"),
        cell: (row) => <span className="num">{shortDate(row.date)}</span>,
        sortValue: (row) => row.date,
        direction: "desc",
        name: (row) => shortDate(row.date),
      }}
      totalLabel={t("drawer.table.total")}
      groups={groups}
      total={{ date: "", ...report.totals }}
      rows={report.days}
      getRowId={(row) => row.date}
    />
  );
}

export function CountryTable({ report, platform }: { report: CountryReport; platform: string | undefined }) {
  const { t } = useTranslation("campaigns");
  const platformInstalls = usePlatformInstallsText(platform);
  const nameOf = useCountryName();
  const groups = useFigureGroups<CountryReport["rows"][number]>({
    spend: (row) => row.spend,
    install: [
      {
        ...metricColumn<CountryReport["rows"][number]>({
          id: "platform-installs",
          header: platformInstalls.header,
          pick: (row) => row.platform_installs,
          format: integer,
          priority: 8,
          reason: platformInstalls.reason,
        }),
        tip: platformInstalls.tip,
      },
    ],
  });
  return (
    <FigureTable
      key={`${report.from}-${report.to}`}
      caption={t("drawer.country.caption")}
      first={{
        header: t("drawer.country.country"),
        cell: (row) => <CountryLabel code={row.country_code} />,
        sortValue: (row) => nameOf(row.country_code),
        direction: "asc",
        name: (row) => nameOf(row.country_code),
      }}
      totalLabel={t("drawer.table.total")}
      groups={groups}
      total={{ country_code: "", ...report.totals }}
      rows={rankCountries(report.rows)}
      getRowId={(row) => row.country_code}
    />
  );
}
