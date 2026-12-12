import { CircleAlert } from "lucide-react";

export function FormAlert({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-control border border-destructive/30 bg-destructive-soft px-3 py-2 text-table text-destructive"
    >
      <CircleAlert aria-hidden="true" className="mt-px size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}
