import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PKG = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(PKG, "title", "title.sh");
const hasSystemJq = existsSync("/usr/bin/jq");

function runTitle(payload, pbtxtByConv = {}) {
  const home = mkdtempSync(join(tmpdir(), "agy-title-"));
  const tmp = join(home, "tmp");
  mkdirSync(tmp, { recursive: true });
  try {
    const annDir = join(home, ".gemini", "antigravity-cli", "annotations");
    for (const [id, content] of Object.entries(pbtxtByConv)) {
      mkdirSync(annDir, { recursive: true });
      writeFileSync(join(annDir, `${id}.pbtxt`), content);
    }
    return spawnSync("sh", [SCRIPT], {
      input: JSON.stringify(payload),
      env: { ...process.env, HOME: home, TMPDIR: tmp },
      encoding: "utf8",
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("annotations/<id>.pbtxt의 title: 항목(일반 따옴표 문자열)을 최우선으로 읽는다", { skip: !hasSystemJq }, () => {
  const res = runTitle(
    {
      conversation_id: "conv-123",
      conversation_title: "Fallback Title",
      workspace: { current_dir: "/workspace/my-proj" },
    },
    { "conv-123": 'updated_at: 123\ntitle: "Live Annotation Title"\n' },
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "Live Annotation Title\n");
});

test("annotations/<id>.pbtxt의 이스케이프 문자열을 복원하고 제어문자를 공백으로 치환한다", { skip: !hasSystemJq }, () => {
  const res = runTitle(
    { conversation_id: "conv_esc" },
    { conv_esc: 'title: "  First\\nSecond\\t\\"Quoted\\"  "\n' },
  );
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, 'First Second "Quoted"\n');
});

test("annotations가 없으면 stdin conversation_title로 폴백하고 제어문자를 정리한다", { skip: !hasSystemJq }, () => {
  const res = runTitle({
    conversation_id: "missing-conv",
    conversation_title: "  Stdin\tTitle\nHere  ",
    workspace: { current_dir: "/workspace/my-proj" },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "Stdin Title Here\n");
});

test("annotations와 conversation_title이 모두 없으면 workspace.current_dir(또는 cwd) basename으로 폴백한다", { skip: !hasSystemJq }, () => {
  const res1 = runTitle({
    conversation_id: "missing-conv",
    workspace: { current_dir: "/workspace/demo-app/" },
  });
  assert.equal(res1.status, 0, res1.stderr);
  assert.equal(res1.stdout, "demo-app\n");

  const res2 = runTitle({
    cwd: "/workspace/cwd-app",
  });
  assert.equal(res2.status, 0, res2.stderr);
  assert.equal(res2.stdout, "cwd-app\n");
});

test("모든 제목 정보가 없으면 Antigravity로 폴백한다", { skip: !hasSystemJq }, () => {
  const res = runTitle({});
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "Antigravity\n");
});
