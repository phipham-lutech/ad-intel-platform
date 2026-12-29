import { useTranslation } from "react-i18next";

import { useAccess } from "../../../app/permissions";
import { LabelledSelect } from "../access/fields";

import type { Schemas } from "../../../api/client";

const SEPARATOR = ",";

interface RoleSelectProps {
  roles: readonly Schemas["Role"][];
  value: readonly string[];
  onChange: (roleIds: string[]) => void;
  disabled?: boolean | undefined;
  error?: string | undefined;
  hint?: string | undefined;
}

// A User holds one Role. One who still has several shows them as they are until another choice replaces them.
export function RoleSelect({ roles, value, onChange, disabled, error, hint }: RoleSelectProps) {
  const { t } = useTranslation("settingsAccess");
  const access = useAccess();
  const current = value.join(SEPARATOR);
  const nameOf = (id: string): string => roles.find((role) => role.id === id)?.name ?? id;
  const choices = roles
    .filter((role) => access.isSystemAdmin || role.level !== "system")
    .map((role) => ({ value: role.id, label: role.name }));
  const options =
    value.length === 0
      ? [{ value: "", label: t("users.rolePlaceholder") }, ...choices]
      : choices.some((choice) => choice.value === current)
        ? choices
        : [{ value: current, label: value.map(nameOf).join(", ") }, ...choices];
  return (
    <LabelledSelect
      label={t("users.roleLabel")}
      value={current}
      options={options}
      onChange={(next) => {
        onChange(next === "" ? [] : next.split(SEPARATOR));
      }}
      disabled={disabled}
      error={error}
      hint={hint}
    />
  );
}
