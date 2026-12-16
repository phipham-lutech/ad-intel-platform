import { TextField } from "./TextField";

import type { FieldTone } from "./TextField";
import type { Ref } from "react";

export const TOTP_LENGTH = 6;

export const digitsOnly = (value: string): string => value.replace(/\D/g, "").slice(0, TOTP_LENGTH);

export const isCompleteCode = (value: string): boolean => value.length === TOTP_LENGTH;

interface CodeFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  disabled?: boolean | undefined;
  autoFocus?: boolean | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  tone?: FieldTone | undefined;
}

export function CodeField({ label, value, onChange, error, disabled, autoFocus, inputRef, tone }: CodeFieldProps) {
  return (
    <TextField
      label={label}
      value={value}
      onChange={(event) => {
        onChange(digitsOnly(event.target.value));
      }}
      error={error}
      disabled={disabled}
      autoFocus={autoFocus}
      inputRef={inputRef}
      tone={tone}
      mono
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={TOTP_LENGTH}
      placeholder="000000"
    />
  );
}
