import {
  Blocks,
  Bot,
  Coins,
  KeyRound,
  Layers,
  Plug,
  Scale,
  ScrollText,
  Shield,
  Tag,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";

import type { PermissionKey } from "../../../../app/permissions";

interface SettingsSectionShape {
  key: string;
  to: string;
  permission: PermissionKey;
  icon: LucideIcon;
}

export const SETTINGS_GROUPS = [
  {
    key: "sources",
    sections: [
      { key: "connections", to: "/settings/connections", permission: "connections.view", icon: Plug },
      { key: "apps", to: "/settings/apps", permission: "connections.view", icon: Blocks },
      { key: "naming", to: "/settings/naming", permission: "connections.view", icon: Tag },
    ],
  },
  {
    key: "rules",
    sections: [
      { key: "formula", to: "/settings/formula", permission: "formulas.view", icon: Scale },
      { key: "fx", to: "/settings/fx", permission: "fx.view", icon: Coins },
      { key: "aiModels", to: "/settings/ai-models", permission: "connections.view", icon: Bot },
    ],
  },
  {
    key: "people",
    sections: [
      { key: "users", to: "/settings/users", permission: "users.view", icon: User },
      { key: "teams", to: "/settings/teams", permission: "teams.view", icon: Users },
      { key: "roles", to: "/settings/roles", permission: "roles.view", icon: Layers },
    ],
  },
  {
    key: "system",
    sections: [
      { key: "security", to: "/settings/security", permission: "security.manage", icon: Shield },
      { key: "audit", to: "/settings/audit", permission: "audit.view", icon: ScrollText },
      { key: "apiKeys", to: "/settings/api-keys", permission: "export_keys.manage", icon: KeyRound },
    ],
  },
] as const satisfies readonly { key: string; sections: readonly SettingsSectionShape[] }[];

export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];
export type SettingsSection = SettingsGroup["sections"][number];
export type SettingsSectionKey = SettingsSection["key"];

// Groups with nothing the user may open are dropped, so no empty group title is left behind.
export const visibleGroups = (
  holds: (permission: PermissionKey) => boolean,
): { key: SettingsGroup["key"]; sections: readonly SettingsSection[] }[] =>
  SETTINGS_GROUPS.map((group) => ({
    key: group.key,
    sections: (group.sections as readonly SettingsSection[]).filter((section) => holds(section.permission)),
  })).filter((group) => group.sections.length > 0);

export const SETTINGS_SECTIONS: readonly SettingsSection[] = SETTINGS_GROUPS.flatMap(
  (group): readonly SettingsSection[] => group.sections,
);
