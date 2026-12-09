#!/usr/bin/env python3
"""Rebuild both map indexes, or verify their contents with --check."""
import argparse
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHELVES = {"objects": ("对象索引", "object"), "processes": ("流程索引", "process")}


def render(folder, title, kind):
    lines = [f"# {title}", "", "<!-- 由 _tools/index.py 生成 -->", ""]
    for path in sorted(folder.glob("*.md")):
        if path.name in {"CONTEXT.md", "_index.md"}:
            continue
        text = path.read_text(encoding="utf-8")
        header = re.match(r"\A---\n(.*?)\n---\n", text, re.S)
        heading = re.search(r"^# (.+)$", text, re.M)
        if not header or not heading:
            raise ValueError(f"{path.name} 缺少卡片头部或标题")
        fields = dict(re.findall(r"^(\w+): (.+)$", header[1], re.M))
        if fields.get("type") != kind or fields.get("status") not in {"stub", "verified", "stale"}:
            raise ValueError(f"{path.name} 的类型或状态无效")
        lines.append(f"- [{heading[1]}]({path.name}) · {fields['status']}")
    if len(lines) == 4:
        raise ValueError(f"{folder.name} 缺少卡片")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    stale = []
    for shelf, (title, kind) in SHELVES.items():
        path = ROOT / shelf / "_index.md"
        expected = render(path.parent, title, kind)
        if args.check:
            if not path.is_file() or path.read_text(encoding="utf-8") != expected:
                stale.append(shelf)
        else:
            path.write_text(expected, encoding="utf-8")
    if stale:
        raise SystemExit("索引待更新：" + "、".join(stale))
    print("2 个索引与卡片一致" if args.check else "已生成 2 个索引")


if __name__ == "__main__":
    main()
