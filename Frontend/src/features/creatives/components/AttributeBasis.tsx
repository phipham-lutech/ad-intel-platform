import { useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";
import { Tooltip } from "../../../components/Tooltip";
import { formatMoment } from "../attributes";

import type { Schemas } from "../../../api/client";

type Basis = Schemas["AttributeBasis"];

const BASIS_STYLES: Record<Basis, string> = {
  video_facts: "border-border bg-surface text-foreground",
  thumbnail: "border-dashed border-warning text-warning",
  text: "border-dashed border-border-strong text-foreground-muted",
};

interface AttributeBasisTagProps {
  attribute: Schemas["CreativeDetailAttribute"];
  name: string;
}

function EvidenceList({ basis, evidence }: { basis: Basis; evidence: readonly Schemas["AttributeEvidence"][] }) {
  const { t } = useTranslation("creatives");
  if (evidence.length === 0) return <p>{t("attributes.basis.noEvidence")}</p>;
  return (
    <ul className="mt-1 flex flex-col gap-0.5">
      {evidence.map((item, index) => (
        <li key={`${String(item.at_ms)}-${String(index)}`} className="flex gap-1.5">
          {basis === "thumbnail" ? null : (
            <span className="num shrink-0 opacity-80">
              {item.at_ms === null ? t("attributes.basis.wholeVideo") : formatMoment(item.at_ms)}
            </span>
          )}
          <q className="min-w-0 break-words">{item.quote}</q>
        </li>
      ))}
    </ul>
  );
}

// What an ai value was read from, as a small tag next to its source. The tag is a button so the evidence (moment and
// quote) opens on hover, keyboard focus and tap; a value read from one thumbnail is marked as a weak guess.
export function AttributeBasisTag({ attribute, name }: AttributeBasisTagProps) {
  const { t } = useTranslation("creatives");
  const [open, setOpen] = useState(false);
  const basis = attribute.basis;
  if (attribute.source !== "ai" || basis === null) return null;
  const label = t(`attributes.basis.${basis}`);
  return (
    <Tooltip
      open={open}
      onOpenChange={setOpen}
      content={
        <span className="flex flex-col text-left">
          <span>{t(`attributes.basis.hint.${basis}`)}</span>
          <EvidenceList basis={basis} evidence={attribute.evidence ?? []} />
        </span>
      }
    >
      <button
        type="button"
        data-basis={basis}
        aria-label={t("attributes.basis.label", { name, basis: label })}
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        className={cn(
          "inline-flex h-5 cursor-pointer items-center rounded-badge border px-1.5 text-caption font-medium",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary",
          BASIS_STYLES[basis],
        )}
      >
        {label}
      </button>
    </Tooltip>
  );
}
