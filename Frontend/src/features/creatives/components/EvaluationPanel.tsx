import { useTranslation } from "react-i18next";

import { toGateResults, toScore } from "../../../app/adapters";
import { DataTable } from "../../../components/DataTable";
import { EmptyState } from "../../../components/EmptyState";
import { GateChecklist } from "../../../components/GateChecklist";
import { LabelBadge } from "../../../components/LabelBadge";
import { Panel } from "../../../components/Panel";
import { ScoreBar } from "../../../components/ScoreBar";
import { TrustDot } from "../../../components/TrustDot";

import { PlatformTag } from "./PlatformTag";

import type { Schemas } from "../../../api/client";
import type { DataTableColumn } from "../../../components/DataTable";

type Evaluation = Schemas["EvaluationSummary"];

interface EvaluationPanelProps {
  evaluations: readonly Evaluation[];
  emptyReason?: string | undefined;
  className?: string | undefined;
}

export function EvaluationPanel({ evaluations, emptyReason, className }: EvaluationPanelProps) {
  const { t } = useTranslation("creatives");
  const columns: DataTableColumn<Evaluation>[] = [
    { id: "platform", header: t("evaluations.platform"), cell: (row) => <PlatformTag platform={row.platform} /> },
    { id: "os", header: t("evaluations.os"), cell: (row) => (row.os === "ios" ? "iOS" : "Android") },
    { id: "cohort", header: t("evaluations.cohort"), cell: (row) => row.cohort_age.toUpperCase() },
    {
      id: "label",
      header: t("evaluations.label"),
      cell: (row) => <LabelBadge label={row.label} platformOnly={row.platform_only} />,
    },
    { id: "score", header: t("evaluations.score"), cell: (row) => <ScoreBar score={toScore(row.score)} /> },
    {
      id: "trust",
      header: t("evaluations.trust"),
      cell: (row) => <TrustDot value={row.data_trust === null ? null : Number(row.data_trust)} />,
    },
    { id: "gates", header: t("evaluations.gates"), cell: (row) => <GateChecklist gates={toGateResults(row.gates)} /> },
  ];
  return (
    <Panel title={t("evaluations.title")} headingLevel={2} bodyClassName="p-0" className={className}>
      <DataTable
        caption={t("evaluations.caption")}
        columns={columns}
        rows={evaluations}
        getRowId={(row) => row.id}
        emptyState={
          <EmptyState
            title={t("evaluations.empty")}
            description={emptyReason ?? t("evaluations.emptyHint")}
            className="py-6"
          />
        }
        className="[&>div]:max-h-none"
      />
    </Panel>
  );
}
