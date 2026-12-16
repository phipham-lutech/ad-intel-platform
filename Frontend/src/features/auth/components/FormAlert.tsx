import { CircleAlert } from "lucide-react";

import { cn } from "../../../components/cn";

import type { FieldTone } from "./TextField";

const TONE_STYLES: Record<FieldTone, string> = {
  default: "rounded-control border-destructive/30 bg-destructive-soft text-destructive",
  inverse: "rounded-panel border-on-brand-danger/50 bg-on-brand-danger/20 text-white",
};

export function FormAlert({ message, tone = "default" }: { message: string; tone?: FieldTone | undefined }) {
  return (
    <div role="alert" className={cn("flex items-start gap-2 border px-3 py-2 text-table", TONE_STYLES[tone])}>
      <CircleAlert aria-hidden="true" className="mt-px size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
