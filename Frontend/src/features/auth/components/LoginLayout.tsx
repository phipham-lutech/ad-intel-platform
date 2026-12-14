import { useTranslation } from "react-i18next";

import { BrandMark } from "../../../components/BrandMark";
import { cn } from "../../../components/cn";

import { LoginScene } from "./LoginScene";
import "./login.css";

import type { ReactNode } from "react";

interface LoginLayoutProps {
  title: string;
  subtitle?: string | undefined;
  children: ReactNode;
}

export function LoginLayout({ title, subtitle, children }: LoginLayoutProps) {
  const { t } = useTranslation("auth");
  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-background">
      <div aria-hidden="true" className="login-panel absolute inset-0 lg:left-auto lg:w-[56%]" />

      <div className="relative grid min-h-screen lg:grid-cols-[minmax(0,1fr)_42%]">
        <aside className="relative hidden flex-col px-10 py-9 lg:flex xl:px-14">
          <Brand />
          <div className="relative flex flex-1 items-center py-8 pr-16 xl:pr-20">
            <div
              aria-hidden="true"
              className="absolute top-1/2 left-[-6%] h-[78%] w-[96%] -translate-y-1/2 rounded-[46%_54%_42%_58%/55%_45%_55%_45%] bg-primary-soft/70"
            />
            <LoginScene className="relative w-full max-w-[580px] xl:max-w-[620px]" />
          </div>
          <div className="relative max-w-md">
            <h2 className="text-[26px] leading-tight font-bold tracking-tight text-balance text-foreground">
              {t("login.hero.title")}
            </h2>
            <p className="mt-2.5 text-body text-foreground-muted">{t("login.hero.body")}</p>
          </div>
        </aside>

        <main className="login-form-region relative flex min-h-screen flex-col px-5 py-8 sm:px-10 lg:pr-12 lg:pl-6 xl:pr-16">
          <div className="lg:hidden">
            <Brand inverted />
          </div>
          <div className="flex flex-1 items-center justify-center py-10">
            <div className="w-full max-w-[380px]">
              <h1 className="text-[34px] leading-tight font-bold tracking-tight text-white">{title}</h1>
              {subtitle ? <p className="mt-2 text-body text-white/70">{subtitle}</p> : null}
              <div className="mt-7">{children}</div>
            </div>
          </div>
          <p className="text-center text-label font-normal text-white/55">{t("login.footer")}</p>
        </main>
      </div>
    </div>
  );
}

function Brand({ inverted = false }: { inverted?: boolean }) {
  return (
    <div className="relative flex items-center gap-3">
      <span className={cn("flex items-center justify-center", inverted && "size-10 rounded-panel bg-white")}>
        <BrandMark size={inverted ? 24 : 32} />
      </span>
      <span className={cn("text-[17px] font-bold tracking-tight", inverted ? "text-white" : "text-foreground")}>
        AdIntel
      </span>
    </div>
  );
}
