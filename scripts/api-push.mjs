// 网络走不通 git push 时的替代方案：Contents API 逐个创建文件
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const REPO = process.argv[2] ?? "leizhihai/pixmend";
const BRANCH = process.argv[3] ?? "main";
const ROOT = process.argv[4] ?? ".";

const token = execSync("gh auth token", { encoding: "utf8" }).trim();
const api = async (method, p, body) => {
  const res = await fetch(`https://api.github.com${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${await res.text()}`);
  return res.json();
};

const files = execSync("git ls-files", { cwd: ROOT, encoding: "utf8" })
  .split("\n").map((s) => s.trim()).filter(Boolean);
console.log(`上传 ${files.length} 个文件到 ${REPO}@${BRANCH}`);

let last = null;
for (const f of files) {
  const buf = fs.readFileSync(path.join(ROOT, f));
  const r = await api("PUT", `/repos/${REPO}/contents/${encodeURIComponent(f).replace(/%2F/g, "/")}`, {
    message: `feat: add ${f}`,
    content: buf.toString("base64"),
    branch: BRANCH,
  });
  last = r.commit.sha;
  process.stdout.write(`  ✓ ${f}\n`);
}
console.log(`完成: ${last?.slice(0, 7)} → https://github.com/${REPO}`);
