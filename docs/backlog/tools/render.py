"""Render docs from docs/backlog/tasks.json (the canonical source). Usage: python3 docs/backlog/tools/render.py"""

import collections
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
BACKLOG = ROOT / "docs/backlog"
SCHEMA = ROOT / ".claude/skills/parallel-first-engineering-skill/schemas/task.schema.json"


def validate(records, schema):
    props = schema["properties"]
    pattern = re.compile(props["id"]["pattern"])
    ids = [r["id"] for r in records]
    errors = ["duplicate ids"] if len(ids) != len(set(ids)) else []
    for r in records:
        errors += [f"{r['id']}: missing {k}" for k in schema["required"] if k not in r]
        errors += [f"{r['id']}: unknown field {k}" for k in r if k not in props]
        if not pattern.match(r["id"]):
            errors.append(f"{r['id']}: bad id")
        if r["type"] not in props["type"]["enum"] or r["status"] not in props["status"]["enum"]:
            errors.append(f"{r['id']}: bad enum")
        for d in r.get("dependencies", []):
            if d["task_id"] not in ids or d["type"] not in ("hard", "soft"):
                errors.append(f"{r['id']}: bad dependency {d['task_id']}")
        if r.get("parent_id") and r["parent_id"] not in ids:
            errors.append(f"{r['id']}: unknown parent")
    return errors


def analyse(tasks):
    hard = {t["id"]: [d["task_id"] for d in t["dependencies"] if d["type"] == "hard"] for t in tasks}
    soft = {t["id"]: [d["task_id"] for d in t["dependencies"] if d["type"] == "soft"] for t in tasks}
    state = {}

    def visit(node, trail):
        if state.get(node) == 1:
            sys.exit("cycle: " + " -> ".join(trail + [node]))
        if state.get(node) != 2:
            state[node] = 1
            for nxt in hard[node] + soft[node]:
                visit(nxt, trail + [node])
            state[node] = 2

    for node in hard:
        visit(node, [])
    points = {t["id"]: t["execution"]["estimated_effort"] for t in tasks}
    wave, finish, prev = {}, {}, {}

    def wave_of(node):
        if node not in wave:
            wave[node] = 1 + max(map(wave_of, hard[node])) if hard[node] else 0
        return wave[node]

    def finish_of(node):
        if node not in finish:
            prev[node] = max(hard[node], key=finish_of, default=None)
            finish[node] = points[node] + (finish_of(prev[node]) if prev[node] else 0)
        return finish[node]

    for node in hard:
        wave_of(node)
        finish_of(node)
    node, path = max(finish, key=finish.get), []
    while node:
        path.append(node)
        node = prev[node]
    return hard, soft, wave, points, path[::-1], finish[path[0]]


def row(cells):
    return "| " + " | ".join(str(c) for c in cells) + " |"


def render_summary(epics, tasks, hard, soft, wave, total):
    lines = ["# AdIntel MVP — Backlog", "", f"Sinh từ `tasks.json` (nguồn chuẩn) bằng `tools/render.py`. "
             f"{len(tasks)} task, {len(epics)} epic, tổng {total} điểm tương đối (không phải giờ).", "",
             "Chi tiết từng task: `tasks/<EPIC>.md`.", ""]
    for epic in epics:
        lines += [f"## {epic['id']} — {epic['title']}", "", epic["objective"], "",
                  row(["ID", "Task", "Wave", "Điểm", "Độ khó", "Ưu tiên", "Phụ thuộc cứng", "Phụ thuộc mềm"]),
                  row(["---"] * 8)]
        for t in (t for t in tasks if t["parent_id"] == epic["id"]):
            ex = t["execution"]
            lines.append(row([t["id"], t["title"], f"W{wave[t['id']]}", ex["estimated_effort"], ex["complexity"],
                              ex["priority"], ", ".join(hard[t["id"]]) or "—", ", ".join(soft[t["id"]]) or "—"]))
        lines.append("")
    return "\n".join(lines)


def render_detail(epic, tasks):
    lines = [f"# {epic['id']} — {epic['title']}", "", epic["objective"], ""]
    for t in tasks:
        lines += [f"## {t['id']} — {t['title']}", "", f"**Mục tiêu:** {t['objective']}", "", "**Trong phạm vi:**"]
        lines += [f"- {s}" for s in t["scope"]["in"]]
        if t["scope"]["out"]:
            lines += ["", "**Ngoài phạm vi:** " + "; ".join(t["scope"]["out"])]
        lines += ["", "**Tiêu chí chấp nhận:**"] + [f"- [ ] {s}" for s in t["acceptance_criteria"]]
        if t["dependencies"]:
            lines += ["", "**Phụ thuộc:**"]
            lines += [f"- {d['task_id']} ({d['type']}): {d['reason']}" for d in t["dependencies"]]
        if t["assumptions"] or t["risks"]:
            lines += ["", "**Giả định / rủi ro:**"] + [f"- {s}" for s in t["assumptions"] + t["risks"]]
        lines += ["", "**File sở hữu:** " + ", ".join(f"`{f}`" for f in t["file_ownership"]),
                  f"**Truy vết:** {', '.join(t['requirement_ids'])}", ""]
    return "\n".join(lines)


def render_mermaid(hard, soft, wave, path):
    node = lambda n: n.replace("-", "_")  # noqa: E731
    lines = ["flowchart LR"]
    for k in sorted(set(wave.values())):
        lines.append(f"  subgraph W{k}[Wave {k}]")
        lines += [f'    {node(n)}["{n}"]' for n in sorted(n for n in wave if wave[n] == k)]
        lines.append("  end")
    for n in hard:
        lines += [f"  {node(m)} --> {node(n)}" for m in hard[n]]
        lines += [f"  {node(m)} -.-> {node(n)}" for m in soft[n]]
    lines += ["  classDef crit stroke:#B42318,stroke-width:2px", f"  class {','.join(map(node, path))} crit"]
    return "\n".join(lines) + "\n"


def render_waves(tasks, hard, wave, points, path, critical, total):
    by_id = {t["id"]: t for t in tasks}
    lines = ["# Execution waves", "", "Wave tính từ phụ thuộc **cứng**. Phụ thuộc mềm không chặn bắt đầu: dùng "
             "mock/fixture theo contract cho tới khi task kia xong, rồi tích hợp.", "",
             f"- Tổng điểm: **{total}**", f"- Đường găng: **{critical}** điểm — {' → '.join(path)}",
             f"- Độ song song lý thuyết (tổng / găng): **{total / critical:.1f}**. Thực tế giới hạn bởi "
             "`max_parallel_tasks` trong manifest và băng thông review.", ""]
    for k in sorted(set(wave.values())):
        ids = sorted(n for n in wave if wave[n] == k)
        lines += [f"## Wave {k} — {len(ids)} task, {sum(points[n] for n in ids)} điểm", "",
                  row(["ID", "Task", "Vai trò", "Điểm", "Chờ (cứng)"]), row(["---"] * 5)]
        lines += [row([n, by_id[n]["title"], by_id[n]["execution"]["role"], points[n], ", ".join(hard[n]) or "—"])
                  for n in ids]
        lines.append("")
    lines += ["## Checkpoint tích hợp", "",
              "- **Sau Wave 1:** khóa contract v1 (CTR-004, CTR-006); đổi sau đó cần review kiến trúc.",
              "- **Pipeline thông suốt:** ING-003 + CORE-002 + CORE-004 chạy end-to-end với Floci/Postgres thật.",
              "- **Evaluation đầu tiên:** EVA-004 trên dữ liệu backfill của 1 App; đối chiếu tay 5 Campaign.",
              "- **Trước FE-009:** API-001, AI-003, IAM-005 chạy trên môi trường docker đầy đủ.", ""]
    return "\n".join(lines)


def main():
    data = json.loads((BACKLOG / "tasks.json").read_text())
    records = data["tasks"]
    errors = validate(records, json.loads(SCHEMA.read_text()))
    if errors:
        sys.exit("\n".join(errors))
    epics = [r for r in records if r["type"] == "epic"]
    tasks = [r for r in records if r["type"] != "epic"]
    hard, soft, wave, points, path, critical = analyse(tasks)
    total = sum(points.values())
    (BACKLOG / "tasks.md").write_text(render_summary(epics, tasks, hard, soft, wave, total))
    (BACKLOG / "tasks").mkdir(exist_ok=True)
    for epic in epics:
        children = [t for t in tasks if t["parent_id"] == epic["id"]]
        (BACKLOG / "tasks" / f"{epic['id']}.md").write_text(render_detail(epic, children))
    (BACKLOG / "dependencies.mmd").write_text(render_mermaid(hard, soft, wave, path))
    (BACKLOG / "execution-waves.md").write_text(render_waves(tasks, hard, wave, points, path, critical, total))
    print(f"{len(tasks)} tasks, {total} points, critical path {critical}: {' -> '.join(path)}")


if __name__ == "__main__":
    main()
