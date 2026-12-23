import * as TabsPrimitive from "@radix-ui/react-tabs";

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
  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange} className={className}>
      <div className={cn("flex min-h-12 flex-wrap items-center gap-2 border-b border-border px-4", barClassName)}>
        <TabsPrimitive.List aria-label={ariaLabel} className="flex max-w-full gap-1 self-stretch overflow-x-auto">
          {items.map((item) => (
            <TabsPrimitive.Trigger
              key={item.value}
              value={item.value}
              disabled={item.disabled}
              className={cn(
                "inline-flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 border-transparent px-2.5 text-table font-medium whitespace-nowrap",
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
