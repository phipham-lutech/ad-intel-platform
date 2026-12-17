import { describe, expect, it } from "vitest";

import { dropOrder, nextPageSize, nextSort, sortRows } from "./tableSort";

describe("sortRows", () => {
  const rows = [
    { id: "a", value: 3 },
    { id: "b", value: null },
    { id: "c", value: 10 },
    { id: "d", value: 1 },
  ];

  it("sorts numbers from large to small and keeps missing values last", () => {
    expect(sortRows(rows, (row) => row.value, "desc").map((row) => row.id)).toEqual(["c", "a", "d", "b"]);
  });

  it("keeps missing values last when ascending too", () => {
    expect(sortRows(rows, (row) => row.value, "asc").map((row) => row.id)).toEqual(["d", "a", "c", "b"]);
  });

  it("sorts Vietnamese names alphabetically", () => {
    const names = [{ name: "Đức" }, { name: "Ai Cập" }, { name: "Bỉ" }];
    expect(sortRows(names, (row) => row.name, "asc").map((row) => row.name)).toEqual(["Ai Cập", "Bỉ", "Đức"]);
  });
});

describe("nextSort", () => {
  it("starts a new column in its first direction and flips the same column", () => {
    const start = { columnId: "spend", direction: "desc" as const };
    expect(nextSort(start, "ctr", "desc")).toEqual({ columnId: "ctr", direction: "desc" });
    expect(nextSort(start, "spend", "desc")).toEqual({ columnId: "spend", direction: "asc" });
    expect(nextSort({ columnId: "spend", direction: "asc" }, "spend", "desc")).toEqual({
      columnId: "spend",
      direction: "desc",
    });
  });
});

describe("dropOrder", () => {
  it("drops the least important columns first", () => {
    const columns = [
      { id: "spend", priority: 1 },
      { id: "clicks", priority: 13 },
      { id: "cpm", priority: 10 },
    ];
    expect(dropOrder(columns)).toEqual(["clicks", "cpm", "spend"]);
  });
});

describe("nextPageSize", () => {
  it("adds ten rows without passing the total", () => {
    expect(nextPageSize(10, 57)).toBe(20);
    expect(nextPageSize(50, 57)).toBe(57);
  });
});
