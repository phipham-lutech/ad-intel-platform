import { useTranslation } from "react-i18next";

import { toGateResults } from "../../../app/adapters";
import { EmptyState } from "../../../components/EmptyState";
import { GateChecklist } from "../../../components/GateChecklist";
import { Panel } from "../../../components/Panel";

import type { Schemas } from "../../../api/client";

export function GatesPanel({ gates }: { gates: readonly Schemas["GateResult"][] }) {
  const { t } = useTranslation("campaigns");
  return (
    <Panel title={t("detail.gatesTitle")}>
      {gates.length === 0 ? (
        <EmptyState title={t("detail.gatesEmpty")} className="py-6" />
      ) : (
        <GateChecklist variant="list" gates={toGateResults(gates)} />
      )}
    </Panel>
  );
}
