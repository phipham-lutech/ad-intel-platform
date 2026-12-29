import * as Menu from "@radix-ui/react-dropdown-menu";
import { Link } from "@tanstack/react-router";
import { ChevronsUpDown, LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useMe } from "../../app/api";
import { cn } from "../../components/cn";
import { useSignOut } from "../auth/api";
import { TWO_FACTOR_PATH } from "../auth/paths";

import { PROFILE_PATH } from "./paths";
import { roleName } from "./roleName";
import { UserAvatar } from "./UserAvatar";

const ITEM_STYLES =
  "flex h-9 cursor-pointer items-center gap-2.5 rounded-control px-2.5 text-body text-foreground outline-none " +
  "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-surface-muted " +
  "[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground-muted";

export function AccountMenu({ collapsed = false }: { collapsed?: boolean | undefined }) {
  const { t } = useTranslation("account");
  const me = useMe();
  const { signOut, pending } = useSignOut();
  const user = me.data;
  if (!user) return null;
  const role = user.roles[0] === undefined ? undefined : roleName(user.roles[0]);

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={t("menu.label")}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-control p-1.5 text-left",
          "hover:bg-background-hover data-[state=open]:bg-background-hover",
          collapsed && "justify-center",
        )}
      >
        <UserAvatar name={user.display_name} email={user.email} avatar={user.avatar} size="md" />
        <span className={cn("min-w-0 flex-1", collapsed && "sr-only")}>
          <span className="block truncate text-body font-semibold">{user.display_name}</span>
          {role ? <span className="block truncate text-label font-normal text-foreground-muted">{role}</span> : null}
        </span>
        <ChevronsUpDown
          aria-hidden="true"
          className={cn("size-4 shrink-0 text-foreground-muted", collapsed && "hidden")}
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          side="top"
          align="start"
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
