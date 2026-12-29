import { cn } from "../../components/cn";

import { avatarUrl } from "./avatars";

const SIZE = {
  sm: "size-7 rounded-badge text-caption",
  md: "size-[34px] rounded-control text-table",
  lg: "size-12 rounded-panel text-section",
} as const;

const TONES = ["bg-sun", "bg-mint", "bg-logo-light", "bg-pink", "bg-coral"] as const;

const toneOf = (key: string): string => {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return TONES[hash % TONES.length] ?? TONES[0];
};

export const initialsOf = (name: string, email = ""): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return email.charAt(0).toUpperCase();
  const first = words[0]?.charAt(0) ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.charAt(0) ?? "") : "";
  return `${first}${last}`.toUpperCase();
};

interface UserAvatarProps {
  name: string;
  email?: string | undefined;
  avatar?: string | null | undefined;
  size: keyof typeof SIZE;
  className?: string | undefined;
}

export function UserAvatar({ name, email, avatar, size, className }: UserAvatarProps) {
  const url = avatarUrl(avatar);
  if (url !== undefined) return <img src={url} alt="" className={cn("shrink-0 rounded-full", SIZE[size], className)} />;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-bold text-foreground",
        toneOf((email ?? name).toLowerCase()),
        SIZE[size],
        className,
      )}
    >
      {initialsOf(name, email)}
    </span>
  );
}
