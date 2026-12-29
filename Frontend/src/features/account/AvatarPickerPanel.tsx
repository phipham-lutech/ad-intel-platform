import { Check, Loader2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "../../components/cn";
import { TabPanel, Tabs } from "../../components/Tabs";
import { useToast } from "../../components/Toast";
import { useSetAvatar } from "../auth/api";
import { translateError } from "../auth/errors";

import { AVATAR_THEMES, avatarIdsOf, avatarUrl, themeOf } from "./avatars";
import { ProfileBlock } from "./ProfileCard";
import { initialsOf } from "./UserAvatar";

import type { Schemas } from "../../api/client";
import type { AvatarTheme } from "./avatars";
import type { ReactNode } from "react";

interface ChoiceProps {
  label: string;
  selected: boolean;
  saving: boolean;
  locked: boolean;
  onPick: () => void;
  children: ReactNode;
}

// Locked with aria-disabled: a disabled button would drop keyboard focus right after the click that started the save.
function Choice({ label, selected, saving, locked, onPick, children }: ChoiceProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      aria-disabled={locked}
      title={label}
      onClick={onPick}
      className={cn(
        "relative flex aspect-square w-full cursor-pointer items-center justify-center rounded-control border-2 border-transparent p-0.5 @xl:p-1 @2xl:aspect-auto @2xl:h-14",
        "hover:bg-surface-muted aria-disabled:cursor-not-allowed",
        "aria-pressed:border-primary aria-pressed:bg-primary-soft",
      )}
    >
      {children}
      {saving ? (
        <span className="absolute inset-0 flex items-center justify-center rounded-control bg-surface/70">
          <Loader2 aria-hidden="true" className="size-5 text-primary motion-safe:animate-spin" />
        </span>
      ) : null}
      {selected ? (
        <span className="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check aria-hidden="true" className="size-3" strokeWidth={3} />
        </span>
      ) : null}
    </button>
  );
}

export function AvatarPickerPanel({ user }: { user: Schemas["CurrentUser"] }) {
  const { t } = useTranslation("account");
  const { t: tAuth } = useTranslation("auth");
  const { toast } = useToast();
  const save = useSetAvatar();
  const [theme, setTheme] = useState<AvatarTheme>(() => themeOf(user.avatar));
  const usesInitials = avatarUrl(user.avatar) === undefined;

  const choiceFor = (avatar: string | null) => ({
    saving: save.isPending && save.variables === avatar,
    locked: save.isPending,
    onPick: () => {
      if (save.isPending || avatar === user.avatar) return;
      save.mutate(avatar, {
        onError: (error) => {
          toast({ kind: "error", message: translateError(tAuth, error) });
        },
      });
    },
  });

  return (
    <ProfileBlock title={t("avatar.title")}>
      <div className="flex items-center gap-3 pb-2">
        <div className="w-14 shrink-0">
          <Choice label={t("avatar.useInitials")} selected={usesInitials} {...choiceFor(null)}>
            <span
              aria-hidden="true"
              className="flex size-full items-center justify-center rounded-full bg-primary-soft text-body font-semibold text-primary-soft-fg"
            >
              {initialsOf(user.display_name, user.email)}
            </span>
          </Choice>
        </div>
        <div className="min-w-0">
          <p className="text-body font-medium">{t("avatar.useInitials")}</p>
          <p className="text-table text-foreground-muted">{t("avatar.body")}</p>
        </div>
      </div>
      <Tabs
        ariaLabel={t("avatar.themes")}
        items={AVATAR_THEMES.map((value) => ({ value, label: t(`avatar.theme.${value}`) }))}
        value={theme}
        onValueChange={(value) => {
          setTheme(value as AvatarTheme);
        }}
        barClassName="max-sm:[&_[role=tab]]:px-1.5"
      >
        <TabPanel value={theme} tabIndex={-1} className="@container pt-4 outline-none">
          <ul className="grid grid-cols-5 gap-2 @sm:grid-cols-7 @[27rem]:grid-cols-10">
            {avatarIdsOf(theme).map((id) => (
              <li key={id}>
                <Choice label={t(`avatar.name.${id}`)} selected={id === user.avatar} {...choiceFor(id)}>
                  <img src={avatarUrl(id)} alt="" className="size-full" />
                </Choice>
              </li>
            ))}
          </ul>
        </TabPanel>
      </Tabs>
    </ProfileBlock>
  );
}
