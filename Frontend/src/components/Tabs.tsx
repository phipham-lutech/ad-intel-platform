import * as TabsPrimitive from "@radix-ui/react-tabs";
import { useEffect, useRef } from "react";

import { cn } from "./cn";
import { formatInteger } from "./format";

import type { ReactNode } from "react";

export interface TabItem {
  value: string;
  label: string;
  count?: number | undefined;
  disabled?: boolean | undefined;
}

interface TabsProps {
  items: readonly TabItem[];
  value: string;
  onValueChange: (value: string) => void;
  ariaLabel: string;
  trailing?: ReactNode | undefined;
  children?: ReactNode | undefined;
  className?: string | undefined;
  barClassName?: string | undefined;
}

export function Tabs({
  items,
  value,
  onValueChange,
  ariaLabel,
  trailing,
  children,
  className,
  barClassName,
}: TabsProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // On a narrow screen the selected tab can sit outside the scroller, for example when a link opens the last one.
  // Only the list scrolls: scrollIntoView would move the page as well.
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[data-state="active"]');
    if (!list || !active) return;
    const frame = list.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.left < frame.left) list.scrollLeft -= frame.left - tab.left;
    else if (tab.right > frame.right) list.scrollLeft += tab.right - frame.right;
  }, [value]);

  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange} className={className}>
      <div className={cn("flex min-h-12 flex-wrap items-center gap-2 border-b border-border", barClassName)}>
        <TabsPrimitive.List
          ref={listRef}
          aria-label={ariaLabel}
          className="flex max-w-full gap-1 self-stretch overflow-x-auto [scrollbar-width:none]"
        >
          {items.map((item) => (
            <TabsPrimitive.Trigger
              key={item.value}
              value={item.value}
              disabled={item.disabled}
              className={cn(
                "inline-flex shrink-0 cursor-pointer items-center gap-1.5 border-b-[3px] border-transparent px-3 text-table font-semibold whitespace-nowrap",
                "focus-visible:rounded-badge focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary",
                "text-foreground-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
                "data-[state=active]:border-primary data-[state=active]:text-primary",
              )}
            >
              {item.label}
              {item.count === undefined ? null : (
                <span className="num text-caption font-normal text-foreground-muted">{formatInteger(item.count)}</span>
              )}
            </TabsPrimitive.Trigger>
          ))}
        </TabsPrimitive.List>
        {trailing ? <div className="ml-auto flex items-center gap-2 py-2">{trailing}</div> : null}
      </div>
      {children}
    </TabsPrimitive.Root>
  );
}

export const TabPanel = TabsPrimitive.Content;
