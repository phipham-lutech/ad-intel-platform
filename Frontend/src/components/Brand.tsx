import { useTranslation } from "react-i18next";

import { BrandMark } from "./BrandMark";
import { cn } from "./cn";

interface BrandProps {
  markOnly?: boolean | undefined;
  inverted?: boolean | undefined;
  className?: string | undefined;
}

export function Brand({ markOnly = false, inverted = false, className }: BrandProps) {
  const { t } = useTranslation("components");
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      {inverted ? (
        <span className="flex size-10 items-center justify-center rounded-panel bg-white">
          <BrandMark size={26} />
        </span>
      ) : (
        <BrandMark size={30} />
      )}
      <span className={cn("flex min-w-0 flex-col leading-none", markOnly && "sr-only")}>
        <span className={cn("truncate text-[17px] leading-5 font-extrabold tracking-tight", inverted && "text-white")}>
          {t("brand.company")}
        </span>
        <span className={cn("truncate text-label font-normal", inverted ? "text-white/80" : "text-foreground-muted")}>
          {t("brand.product")}
        </span>
      </span>
    </span>
  );
}
