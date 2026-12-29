import * as Menu from "@radix-ui/react-dropdown-menu";
import { Link } from "@tanstack/react-router";
import { LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../app/api";
import { cn } from "../../components/cn";
import { useSignOut } from "../auth/api";
import { TWO_FACTOR_PATH } from "../auth/paths";

import { PROFILE_PATH } from "./paths";
import { UserAvatar } from "./UserAvatar";

const ITEM_STYLES =
  "flex h-9 cursor-pointer items-center gap-2.5 rounded-control px-2.5 text-body text-foreground outline-none " +
  "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-surface-muted " +
  "[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground-muted";

export function AccountMenu() {
  const { t } = useTranslation("account");
  const me = useMe();
  const { signOut, pending } = useSignOut();
  const user = me.data;
  if (!user) return null;
  const role = user.roles[0];

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={t("menu.label")}
        className="ml-1 flex h-9 cursor-pointer items-center gap-2 rounded-full py-1 pr-1 pl-1 hover:bg-surface-muted data-[state=open]:bg-surface-muted"
      >
        {role ? (
          <span className="hidden h-7 items-center gap-1.5 rounded-full bg-primary-soft px-2.5 text-label text-primary-soft-fg sm:inline-flex">
            <ShieldCheck aria-hidden="true" className="size-3.5" />
            {role}
          </span>
        ) : null}
        <UserAvatar name={user.display_name} email={user.email} avatar={user.avatar} size="sm" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={8}
          className="z-50 w-72 max-w-[calc(100vw-1rem)] rounded-panel border border-border bg-surface p-1 shadow-menu"
        >
          <div className="flex items-center gap-3 px-2.5 py-2.5">
            <UserAvatar name={user.display_name} email={user.email} avatar={user.avatar} size="md" />
            <div className="min-w-0">
              <p className="truncate text-body font-semibold" title={user.display_name}>
                {user.display_name}
              </p>
              <p className="truncate text-label font-normal text-foreground-muted" title={user.email}>
                {user.email}
              </p>
            </div>
          </div>
          <Menu.Separator className="my-1 h-px bg-border" />
          <Menu.Item asChild className={ITEM_STYLES}>
            <Link to={PROFILE_PATH}>
              <UserRound aria-hidden="true" />
              {t("menu.profile")}
            </Link>
          </Menu.Item>
          <Menu.Item asChild className={ITEM_STYLES}>
            <Link to={TWO_FACTOR_PATH}>
              <ShieldCheck aria-hidden="true" />
              {t("menu.twoFactor")}
            </Link>
          </Menu.Item>
          <Menu.Separator className="my-1 h-px bg-border" />
          <Menu.Item
            disabled={pending}
            onSelect={signOut}
            className={cn(ITEM_STYLES, "text-destructive [&_svg]:text-destructive")}
          >
            <LogOut aria-hidden="true" />
            {pending ? t("menu.signingOut") : t("menu.signOut")}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
