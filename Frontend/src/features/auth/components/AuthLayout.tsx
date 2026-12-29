import { useTranslation } from "react-i18next";

import { Brand } from "../../../components/Brand";
import { cn } from "../../../components/cn";

import { Skyline } from "./Skyline";

import type { ReactNode } from "react";

interface AuthLayoutProps {
  title: string;
  subtitle?: string | undefined;
  // For longer steps: a wider form, and below 1024px only the brand stays above it.
  wide?: boolean | undefined;
  children: ReactNode;
}

export function AuthLayout({ title, subtitle, wide = false, children }: AuthLayoutProps) {
  const { t } = useTranslation("auth");
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-surface lg:grid-cols-[minmax(0,1.15fr)_minmax(420px,1fr)] lg:grid-rows-1">
      <aside
        className={cn(
          "flex min-w-0 flex-col overflow-hidden bg-primary pt-6 pl-6 text-white",
          "lg:sticky lg:top-0 lg:h-dvh lg:pt-9 lg:pl-12",
          wide && "max-lg:pb-6",
        )}
      >
        <Brand inverted />
        <p
          className={cn(
            "my-7 mr-6 max-w-[13em] text-[clamp(30px,3.3vw,46px)] leading-[1.16] font-extrabold tracking-[-0.025em] text-balance",
            "lg:mt-[9vh] lg:mb-[6vh]",
            wide && "max-lg:hidden",
          )}
        >
          {t("layout.headline")}
        </p>
        <Skyline
          className={cn(
            "max-lg:mr-6 max-lg:ml-auto max-lg:h-[170px] max-lg:w-[min(342px,100%-24px)] lg:mr-12 lg:min-h-0 lg:flex-1",
            wide && "max-lg:hidden",
          )}
        />
      </aside>
      <main className="flex min-w-0 justify-center px-6 py-9 lg:items-center">
        <div className={cn("w-full", wide ? "max-w-[440px]" : "max-w-[380px]")}>
          <h1 className="text-[26px] leading-8 font-bold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-1.5 text-body text-foreground-muted">{subtitle}</p> : null}
          <div className="mt-5 flex flex-col gap-4.5">{children}</div>
        </div>
      </main>
    </div>
  );
}
