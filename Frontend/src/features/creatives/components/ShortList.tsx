import { useState } from "react";
import { useTranslation } from "react-i18next";

// How many Platform Media the drawer shows before "+n"; the full page lists them all.
export const DRAWER_MEDIA_LIMIT = 5;

interface ShortList<T> {
  shown: readonly T[];
  // How many items the short form leaves out; 0 means there is nothing to expand.
  extra: number;
  expanded: boolean;
  setExpanded: (expanded: boolean) => void;
}

export function useShortList<T>(items: readonly T[], limit: number | undefined): ShortList<T> {
  const [expanded, setExpanded] = useState(false);
  const extra = limit === undefined ? 0 : Math.max(0, items.length - limit);
  return { shown: extra === 0 || expanded ? items : items.slice(0, limit), extra, expanded, setExpanded };
}

interface MoreMediaButtonProps {
  extra: number;
  expanded: boolean;
  onToggle: () => void;
}

export function MoreMediaButton({ extra, expanded, onToggle }: MoreMediaButtonProps) {
  const { t } = useTranslation("creatives");
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      className="inline-flex h-8 cursor-pointer items-center rounded-control px-2 text-table font-medium text-primary hover:bg-primary-soft"
    >
      {expanded ? t("media.less") : t("media.more", { count: extra })}
    </button>
  );
}
