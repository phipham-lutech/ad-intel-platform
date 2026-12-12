import { useState } from "react";

interface PagerState {
  key: string;
  stack: (string | undefined)[];
  cursor: string | undefined;
}

export interface CursorPager {
  cursor: string | undefined;
  pageIndex: number;
  hasPrevious: boolean;
  goNext: (nextCursor: string) => void;
  goPrevious: () => void;
}

const fresh = (key: string): PagerState => ({ key, stack: [], cursor: undefined });

export const useCursorPager = (resetKey: string): CursorPager => {
  const [state, setState] = useState<PagerState>(fresh(resetKey));
  const active = state.key === resetKey ? state : fresh(resetKey);
  return {
    cursor: active.cursor,
    pageIndex: active.stack.length,
    hasPrevious: active.stack.length > 0,
    goNext: (nextCursor) => {
      setState({ key: resetKey, stack: [...active.stack, active.cursor], cursor: nextCursor });
    },
    goPrevious: () => {
      setState({ key: resetKey, stack: active.stack.slice(0, -1), cursor: active.stack.at(-1) });
    },
  };
};
