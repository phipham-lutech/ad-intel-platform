import { useTranslation } from "react-i18next";

import { PendingValue } from "../../../components/PendingValue";
import { buildAttributeRows, isTrusted } from "../attributes";

import type { Schemas } from "../../../api/client";

interface AttributeChipsProps {
  attributes: readonly Schemas["AttributeValue"][];
  max?: number;
}

export function AttributeChips({ attributes, max = 2 }: AttributeChipsProps) {
  const { t } = useTranslation("creatives");
  const trusted = buildAttributeRows(attributes).flatMap((row) =>
    row.current !== null && isTrusted(row.current) ? [{ name: row.name, value: row.current.value }] : [],
  );
  if (trusted.length === 0) return <PendingValue value={null} reason={t("list.noAttributes")} />;
  const shown = trusted.slice(0, max);
  const rest = trusted.length - shown.length;
  return (
    <span className="inline-flex items-center gap-1">
      {shown.map((item) => (
        <span
          key={item.name}
          title={t(`attributes.names.${item.name}`, { defaultValue: item.name })}
          className="inline-flex h-5 items-center rounded-badge bg-neutral-badge px-1.5 text-caption font-medium text-neutral-badge-fg"
        >
          {item.value}
        </span>
      ))}
      {rest > 0 ? (
        <span className="text-caption text-foreground-muted">{t("list.moreAttributes", { count: rest })}</span>
      ) : null}
    </span>
  );
}
