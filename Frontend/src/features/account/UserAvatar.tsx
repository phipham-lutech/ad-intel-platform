import { cn } from "../../components/cn";

import { avatarUrl } from "./avatars";

const SIZE = { sm: "size-7 text-caption", md: "size-9 text-label", lg: "size-16 text-page" } as const;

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
  avatar: string | null;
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
        "inline-flex shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-primary-soft-fg",
        SIZE[size],
        className,
      )}
    >
      {initialsOf(name, email)}
    </span>
  );
}
