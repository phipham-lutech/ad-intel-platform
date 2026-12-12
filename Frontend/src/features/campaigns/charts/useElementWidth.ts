import { useCallback, useLayoutEffect, useRef, useState } from "react";

import type { RefCallback } from "react";

export const useElementWidth = (): [RefCallback<HTMLElement>, number] => {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);

  useLayoutEffect(
    () => () => {
      observer.current?.disconnect();
    },
    [],
  );

  const ref = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (node === null) return;
    setWidth(Math.round(node.getBoundingClientRect().width));
    observer.current = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry !== undefined) setWidth(Math.round(entry.contentRect.width));
    });
    observer.current.observe(node);
  }, []);

  return [ref, width];
};
