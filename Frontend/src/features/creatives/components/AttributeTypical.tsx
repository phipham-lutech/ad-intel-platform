import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Tooltip } from "../../../components/Tooltip";

export function TypicalMark() {
  const { t } = useTranslation("creatives");
  return (
    <Tooltip content={t("attributes.typicalTip")}>
      <span tabIndex={0} className="inline-flex items-center text-success">
        <Check aria-hidden="true" className="size-3.5" />
        <span className="sr-only">{t("attributes.typical")}</span>
      </span>
    </Tooltip>
  );
}
