#!/usr/bin/env bun
/**
 * The daily development log. Run at the end of a session (`bun run devlog`):
 *
 *  - creates `devlog/YYYY-MM-DD.md` with today's git commits under 已完成, and carries the
 *    previous day's unchecked 待办 into the new file;
 *  - if the file exists, appends only commits it doesn't mention yet (idempotent), so running it
 *    twice does not duplicate lines. Notes written by hand are never rewritten.
 *
 * The human parts (今日目标, 验证, 待办) are filled in the file itself; this tool only automates
 * the commit list and the carry-over.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dir = join(root, "devlog");
mkdirSync(dir, { recursive: true });

const now = new Date();
const pad = (n: number) => String(n).padStart(2, "0");
const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const file = join(dir, `${date}.md`);
const fileOf = (d: string) => join(dir, `${d}.md`);

function git(args: string[]): string {
  const r = Bun.spawnSync(["git", "-C", root, ...args], { stdout: "pipe", stderr: "pipe" });
  return r.success ? r.stdout.toString().trim() : "";
}

/** Commits on the current branch since local midnight, as "- <short hash> <subject>". */
function todaysCommits(): string[] {
  // only the configured author's commits: a merge of upstream would otherwise flood the log
  const owner = git(["config", "user.email"]);
  const out = git(["log", `--since=${date}T00:00:00`, ...(owner ? [`--author=${owner}`] : []), "--pretty=format:- %h %s"]);
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** The previous log's unchecked "- [ ]" items, to carry into the new day. */
function carriedTodos(): string[] {
  const logs = readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f) && f < `${date}.md`)
    .sort();
  const prev = logs[logs.length - 1];
  if (!prev) return [];
  const text = readFileSync(fileOf(prev.slice(0, 10)), "utf8");
  const section = text.split(/^## 待办/m)[1] ?? "";
  const body = section.split(/^## /m)[0] ?? section;
  return body
    .split(/\r?\n/)
    .filter((l) => /^\s*-\s*\[ \]/.test(l))
    .map((l) => l.replace(/^\s*/, ""));
}

const commits = todaysCommits();

if (!existsSync(file)) {
  const carried = carriedTodos();
  const lines = [
    `# ${date} 开发日志`,
    "",
    "## 今日目标",
    "- （开始工作时填写）",
    "",
    "## 已完成",
    ...(commits.length ? commits : ["- （今天还没有提交）"]),
    "",
    "## 验证",
    "- （填写今天运行过的检查：typecheck / build / test / lint / 浏览器实测）",
    "",
    "## 待办（下一天）",
    ...(carried.length ? carried : ["- [ ] （下一天填写）"]),
    "",
  ];
  writeFileSync(file, lines.join("\n"));
  console.log(`created ${file}`);
} else {
  const text = readFileSync(file, "utf8");
  const fresh = commits.filter((c) => {
    const hash = c.slice(2).split(/\s+/)[0];
    return hash && !text.includes(hash);
  });
  if (!fresh.length) {
    console.log(`up to date ${file}`);
  } else {
    const marker = "## 已完成";
    if (text.includes(marker)) {
      const at = text.indexOf(marker) + marker.length;
      writeFileSync(file, `${text.slice(0, at)}\n${fresh.join("\n")}${text.slice(at)}`);
    } else {
      writeFileSync(file, `${text}\n\n## 已完成\n${fresh.join("\n")}\n`);
    }
    console.log(`updated ${file} (+${fresh.length} commit${fresh.length === 1 ? "" : "s"})`);
  }
}
