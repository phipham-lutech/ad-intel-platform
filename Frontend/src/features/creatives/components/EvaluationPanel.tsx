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

export function EvaluationPanel({ evaluations }: { evaluations: readonly Evaluation[] }) {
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
    { id: "trust", header: t("evaluations.trust"), cell: (row) => <TrustDot value={Number(row.data_trust)} /> },
    { id: "gates", header: t("evaluations.gates"), cell: (row) => <GateChecklist gates={toGateResults(row.gates)} /> },
    { id: "peers", header: t("evaluations.peers"), align: "right", cell: (row) => row.peer_size },
    { id: "date", header: t("evaluations.date"), align: "right", cell: (row) => row.eval_date },
  ];
  return (
    <Panel title={t("evaluations.title")} headingLevel={2} bodyClassName="p-0">
      <DataTable
        caption={t("evaluations.caption")}
        columns={columns}
        rows={evaluations}
        getRowId={(row) => row.id}
        emptyState={<EmptyState title={t("evaluations.empty")} description={t("evaluations.emptyHint")} />}
        className="[&>div]:max-h-none"
      />
    </Panel>
  );
}
