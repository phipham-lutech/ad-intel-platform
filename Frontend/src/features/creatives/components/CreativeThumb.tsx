import { Image as ImageIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../../components/cn";

interface CreativeThumbProps {
  src: string | null;
  size: "sm" | "row" | "md" | "fill" | "preview";
  className?: string | undefined;
}

const SIZES = {
  sm: "size-8",
  row: "size-10",
  md: "size-12",
  fill: "aspect-square w-full",
  preview: "aspect-square w-full",
} as const;

export function CreativeThumb({ src, size, className }: CreativeThumbProps) {
  const [failed, setFailed] = useState(false);
  const shared = cn("shrink-0 overflow-hidden rounded-badge bg-surface-muted", SIZES[size], className);
  if (src === null || failed) {
    return (
      <span aria-hidden="true" className={cn(shared, "grid place-items-center text-foreground-subtle")}>
        <ImageIcon className={size === "fill" || size === "preview" ? "size-8" : "size-4"} />
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => {
        setFailed(true);
      }}
      className={cn(shared, size === "preview" ? "object-contain" : "object-cover")}
    />
  );
}
