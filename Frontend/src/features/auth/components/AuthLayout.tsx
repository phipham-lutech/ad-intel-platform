import { BrandMark } from "../../../components/BrandMark";
import { cn } from "../../../components/cn";

import type { ReactNode } from "react";

interface AuthLayoutProps {
  title: string;
  subtitle?: string | undefined;
  wide?: boolean | undefined;
  children: ReactNode;
}

export function AuthLayout({ title, subtitle, wide = false, children }: AuthLayoutProps) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-background px-4 py-10">
      <div className="flex items-center gap-2">
        <BrandMark size={22} />
        <span className="text-section">AdIntel</span>
      </div>
      <div
        className={cn(
          "w-full rounded-panel border border-border bg-surface p-6",
          wide ? "max-w-[480px]" : "max-w-[400px]",
        )}
      >
        <h1 className="text-page">{title}</h1>
        {subtitle ? <p className="mt-1 text-table text-foreground-muted">{subtitle}</p> : null}
        <div className="mt-5 flex flex-col gap-4">{children}</div>
      </div>
    </main>
  );
}
