import { useTranslation } from "react-i18next";

import { cn } from "../../../components/cn";

interface PlatformTagProps {
  platform: string;
  className?: string | undefined;
}

const KNOWN = new Set(["meta", "google", "tiktok"]);

export function PlatformTag({ platform, className }: PlatformTagProps) {
  const { t } = useTranslation("components");
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}>
      <span
        aria-hidden="true"
        className="size-2 rounded-[2px] bg-foreground-subtle"
        style={KNOWN.has(platform) ? { background: `var(--platform-${platform})` } : undefined}
      />
      {t(`filters.${platform}`, { defaultValue: platform })}
    </span>
  );
}
