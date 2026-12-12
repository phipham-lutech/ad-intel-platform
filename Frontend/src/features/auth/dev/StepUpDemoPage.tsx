import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../../../components/Button";
import { PageHeader } from "../../../components/PageHeader";
import { useStepUpAuth } from "../StepUpProvider";

export function StepUpDemoPage() {
  const { t } = useTranslation("auth");
  const { ensureStepUp } = useStepUpAuth();
  const [result, setResult] = useState<"done" | "cancelled" | null>(null);
  return (
    <>
      <PageHeader title={t("dev.title")} meta={[t("dev.body")]} />
      <div className="flex flex-col items-start gap-3">
        <Button
          onClick={() => {
            void ensureStepUp().then((granted) => {
              setResult(granted ? "done" : "cancelled");
            });
          }}
        >
          {t("dev.trigger")}
        </Button>
        {result ? <p role="status">{t(`dev.${result}`)}</p> : null}
      </div>
    </>
  );
}
