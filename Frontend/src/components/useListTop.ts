import { useEffect, useRef } from "react";

import type { RefObject } from "react";

// A list has no scroll of its own, so a new page of rows starts at its top only if the page scrolls back up to it.
export const useListTop = (list: RefObject<HTMLElement | null>, firstRow: number | undefined): void => {
  const shown = useRef(firstRow);
  useEffect(() => {
    if (shown.current === firstRow) return;
    shown.current = firstRow;
    const element = list.current;
    if (!element) return;
    const margin = Number.parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
    if (element.getBoundingClientRect().top < margin) element.scrollIntoView({ block: "start" });
  }, [list, firstRow]);
};
