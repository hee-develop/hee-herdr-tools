import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RESUME = join(ROOT, "extensions", "herdr-resume", "herdr-resume.sh");
const REGISTER = join(ROOT, "extensions", "herdr-resume", "register-hooks.sh");
const INSTALLER = join(ROOT, "scripts", "hee-herdr-tools.sh");
const hasJq = spawnSync("jq", ["--version"]).status === 0;
const hasRsync = spawnSync("rsync", ["--version"]).status === 0;

// 훅 환경변수가 새어 들어가지 않게 지운 환경
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const k of ["HC_TERMINAL_ID", "OSC7577_TOKEN", "HERDR_RESUME_DRY_RUN"]) delete env[k];
  return { ...env, ...extra };
}

function tmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// plan 출력에서 SELF·launch 줄을 빼고, bin 줄은 basename으로 바꾼다. launch 형태가 아니면(원래 argv 그대로) 첫 줄만 basename.
function plan(agent, ...argv) {
  const r = spawnSync("bash", [RESUME, "plan", agent, "s1", "--", ...argv], { env: cleanEnv(), encoding: "utf8" });
  assert.equal(r.status, 0);
  const lines = r.stdout.split("\n").filter((_, i, a) => i < a.length - 1);
  if (lines.length === 0) return [];
  if (lines[1] === "launch") {
    const [, , a, sid, bin, ...flags] = lines;
    return [a, sid, basename(bin), ...flags];
  }
  return [basename(lines[0]), ...lines.slice(1)];
}

test("plan agy: 권한 우회 플래그와 값 옵션은 유지하고 세션 선택은 제거한다", () => {
  assert.deepEqual(plan("agy", "agy", "--model", "A B", "--dangerously-skip-permissions", "-r", "old", "--effort=high"),
    ["agy", "s1", "agy", "--model", "A B", "--dangerously-skip-permissions", "--effort=high"]);
});

test("plan agy: 대시 하나의 긴 옵션과 초기 프롬프트", () => {
  assert.deepEqual(plan("agy", "agy", "-model", "x", "-i", "hello there", "--sandbox"),
    ["agy", "s1", "agy", "-model", "x", "--sandbox"]);
});

test("plan agy: 비대화형·하위 명령은 등록하지 않는다", () => {
  assert.deepEqual(plan("agy", "agy", "-p", "q"), []);
  assert.deepEqual(plan("agy", "agy", "models"), []);
});

test("plan agy: 첫 위치 인자 뒤는 모두 버린다", () => {
  assert.deepEqual(plan("agy", "agy", "--model", "m", "fooPrompt", "--sandbox"), ["agy", "s1", "agy", "--model", "m"]);
});

test("plan agy: --new-project와 --continue는 제거하고 --project는 유지한다", () => {
  assert.deepEqual(plan("agy", "agy", "--new-project", "--continue", "--project", "p"),
    ["agy", "s1", "agy", "--project", "p"]);
});

test("plan claude: 플래그 유지, 세션 선택·프롬프트 제거", () => {
  assert.deepEqual(plan("claude", "claude", "--model", "opus", "--dangerously-skip-permissions", "-r", "x", "prompt"),
    ["claude", "s1", "claude", "--model", "opus", "--dangerously-skip-permissions"]);
});

test("plan claude: 비대화형은 등록하지 않고 agents는 원래 argv 그대로", () => {
  assert.deepEqual(plan("claude", "claude", "-p", "hi"), []);
  assert.deepEqual(plan("claude", "claude", "agents"), ["claude", "agents"]);
});

test("plan codex: exec는 등록하지 않고 resume 하위 명령과 세션 ID는 버린다", () => {
  assert.deepEqual(plan("codex", "codex", "exec", "hi"), []);
  assert.deepEqual(plan("codex", "codex", "--yolo", "-m", "gpt", "resume", "abc"),
    ["codex", "s1", "codex", "--yolo", "-m", "gpt"]);
});

test("launch: agy 대화 파일이 있으면 --conversation을 붙이고 없으면 붙이지 않는다", () => {
  const t = tmp("herdr-resume-launch-");
  try {
    const run = () => spawnSync("bash", [RESUME, "launch", "agy", "conv-1", "/x/agy", "--model", "m"], {
      env: cleanEnv({ HOME: t.dir, HERDR_RESUME_DRY_RUN: "1" }), encoding: "utf8",
    });
    let r = run();
    assert.equal(r.status, 0);
    assert.deepEqual(r.stderr.trim().split("\n"), ["/x/agy", "--model", "m"]);
    const conv = join(t.dir, ".gemini", "antigravity-cli", "conversations");
    mkdirSync(conv, { recursive: true });
    writeFileSync(join(conv, "conv-1.db"), "");
    r = run();
    assert.deepEqual(r.stderr.trim().split("\n"), ["/x/agy", "--model", "m", "--conversation", "conv-1"]);
  } finally { t.cleanup(); }
});

test("hook: herdr 터미널이 아니면 agy는 {}만, claude는 아무것도 출력하지 않는다", { skip: !hasJq }, () => {
  const agy = spawnSync("bash", [RESUME, "hook", "agy"], { env: cleanEnv(), input: "{}", encoding: "utf8" });
  assert.equal(agy.status, 0);
  assert.equal(agy.stdout, "{}\n");
  const claude = spawnSync("bash", [RESUME, "hook", "claude"], { env: cleanEnv(), input: "{}", encoding: "utf8" });
  assert.equal(claude.status, 0);
  assert.equal(claude.stdout, "");
});

// ---- register-hooks.sh ----
const OTHER = { type: "command", command: "/Users/x/other.sh", timeout: 3 };

function homeFixture({ claude = true, codex = true, gemini = true } = {}) {
  const t = tmp("herdr-resume-reg-");
  const files = {
    claude: join(t.dir, ".claude", "settings.json"),
    codex: join(t.dir, ".codex", "hooks.json"),
    agy: join(t.dir, ".gemini", "config", "hooks.json"),
  };
  if (claude) {
    mkdirSync(join(t.dir, ".claude"), { recursive: true });
    writeFileSync(files.claude, JSON.stringify({ theme: "dark", hooks: { SessionStart: [{ hooks: [OTHER] }], Stop: [{ hooks: [OTHER] }] } }, null, 2) + "\n");
  }
  if (codex) {
    mkdirSync(join(t.dir, ".codex"), { recursive: true });
    writeFileSync(files.codex, JSON.stringify({ hooks: { SessionStart: [{ matcher: "", hooks: [OTHER] }] } }, null, 2) + "\n");
  }
  if (gemini) {
    mkdirSync(join(t.dir, ".gemini", "config"), { recursive: true });
    writeFileSync(files.agy, JSON.stringify({ other: { SessionStart: [OTHER] } }, null, 2) + "\n");
  }
  return { ...t, home: t.dir, files };
}

function register(home, ...args) {
  return spawnSync("sh", [REGISTER, ...args], { env: { ...process.env, HEE_HERDR_TOOLS_HOME: home }, encoding: "utf8" });
}

const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const snapshot = (files) => Object.values(files).filter(existsSync).map((f) => [readFileSync(f, "utf8"), statSync(f).mtimeMs]);

function backupFiles(home) {
  const root = join(home, ".local", "state", "hee-herdr-tools", "backup");
  if (!existsSync(root)) return [];
  const out = [];
  for (const stamp of readdirSync(root)) {
    for (const agent of readdirSync(join(root, stamp, "hooks"))) {
      for (const f of readdirSync(join(root, stamp, "hooks", agent))) out.push(`${agent}/${f}`);
    }
  }
  return out.sort();
}

test("register-hooks: 적용하면 세 파일에 훅이 생기고 기존 훅은 보존되며 백업이 만들어진다", { skip: !hasJq }, () => {
  const f = homeFixture();
  try {
    assert.equal(register(f.home, "--check").status, 1);
    const r = register(f.home);
    assert.equal(r.status, 0, r.stderr);
    const script = join(f.home, ".claude", "scripts", "herdr-resume.sh");
    const claude = readJson(f.files.claude);
    assert.equal(claude.theme, "dark");
    assert.deepEqual(claude.hooks.Stop, [{ hooks: [OTHER] }]);
    assert.deepEqual(claude.hooks.SessionStart, [{ hooks: [OTHER] }, { hooks: [{ type: "command", command: `${script} hook`, timeout: 5 }] }]);
    const codex = readJson(f.files.codex);
    assert.deepEqual(codex.hooks.SessionStart, [{ matcher: "", hooks: [OTHER] }, { matcher: "", hooks: [{ type: "command", command: `${script} hook codex`, timeout: 10 }] }]);
    const agy = readJson(f.files.agy);
    assert.deepEqual(agy.other, { SessionStart: [OTHER] });
    const entry = { type: "command", command: `${script} hook agy`, timeout: 10 };
    assert.deepEqual(agy["herdr-resume"], { SessionStart: [entry], PreInvocation: [entry] });
    assert.deepEqual(backupFiles(f.home), ["agy/hooks.json", "claude/settings.json", "codex/hooks.json"]);
    assert.match(r.stdout, /스크립트를 먼저 설치하세요/);
  } finally { f.cleanup(); }
});

test("register-hooks: 두 번째 실행은 파일을 바꾸지 않고 --check는 0이다", { skip: !hasJq }, () => {
  const f = homeFixture();
  try {
    assert.equal(register(f.home).status, 0);
    const before = snapshot(f.files);
    // mtime 차이가 드러나도록 잠깐 기다린다.
    spawnSync("sleep", ["1.1"]);
    const r = register(f.home);
    assert.equal(r.status, 0);
    assert.deepEqual(snapshot(f.files), before);
    assert.equal(register(f.home, "--check").status, 0);
  } finally { f.cleanup(); }
});

test("register-hooks: --dry-run은 파일을 바꾸지 않고 diff를 출력한다", { skip: !hasJq }, () => {
  const f = homeFixture();
  try {
    const before = snapshot(f.files);
    const r = register(f.home, "--dry-run");
    assert.equal(r.status, 0);
    assert.match(r.stdout, /\+.*herdr-resume\.sh hook agy/);
    assert.deepEqual(snapshot(f.files), before);
    assert.deepEqual(backupFiles(f.home), []);
  } finally { f.cleanup(); }
});

test("register-hooks: 설정 폴더가 없는 에이전트는 건너뛰고 파일을 만들지 않는다", { skip: !hasJq }, () => {
  const f = homeFixture({ codex: false, gemini: false });
  try {
    const r = register(f.home);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /건너뜀\(codex\)/);
    assert.match(r.stdout, /건너뜀\(agy\)/);
    assert.ok(!existsSync(join(f.home, ".codex")));
    assert.ok(!existsSync(join(f.home, ".gemini")));
    assert.equal(register(f.home, "--check").status, 0);
  } finally { f.cleanup(); }
});

test("register-hooks: 설정 파일이 없어도 폴더가 있으면 새로 만든다", { skip: !hasJq }, () => {
  const f = homeFixture({ claude: false, codex: false, gemini: false });
  try {
    mkdirSync(join(f.home, ".claude"));
    mkdirSync(join(f.home, ".gemini"));
    assert.equal(register(f.home).status, 0);
    assert.equal(readJson(f.files.claude).hooks.SessionStart.length, 1);
    assert.ok(readJson(f.files.agy)["herdr-resume"].PreInvocation);
  } finally { f.cleanup(); }
});

test("register-hooks: ~/... 경로 형태의 기존 등록도 등록된 것으로 본다", { skip: !hasJq }, () => {
  const f = homeFixture();
  try {
    const c = (suffix) => ({ type: "command", command: `~/.claude/scripts/herdr-resume.sh hook${suffix}`, timeout: 5 });
    writeFileSync(f.files.claude, JSON.stringify({ hooks: { SessionStart: [{ hooks: [c("")] }] } }));
    writeFileSync(f.files.codex, JSON.stringify({ hooks: { SessionStart: [{ matcher: "", hooks: [c(" codex")] }] } }));
    writeFileSync(f.files.agy, JSON.stringify({ mine: { SessionStart: [c(" agy")], PreInvocation: [c(" agy")] } }));
    const before = snapshot(f.files);
    assert.equal(register(f.home, "--check").status, 0);
    assert.equal(register(f.home).status, 0);
    assert.deepEqual(snapshot(f.files), before);
    // claude 형태(`hook claude`)도 인정하지만, `hook codex`는 claude 등록으로 보지 않는다.
    writeFileSync(f.files.claude, JSON.stringify({ hooks: { SessionStart: [{ hooks: [c(" claude")] }] } }));
    assert.equal(register(f.home, "--check").status, 0);
    writeFileSync(f.files.claude, JSON.stringify({ hooks: { SessionStart: [{ hooks: [c(" codex")] }] } }));
    assert.equal(register(f.home, "--check").status, 1);
  } finally { f.cleanup(); }
});

test("register-hooks: agy는 SessionStart만 있으면 herdr-resume 키를 채우고 다른 키는 건드리지 않는다", { skip: !hasJq }, () => {
  const f = homeFixture();
  try {
    const half = { type: "command", command: "~/.claude/scripts/herdr-resume.sh hook agy", timeout: 10 };
    writeFileSync(f.files.agy, JSON.stringify({ mine: { SessionStart: [half] } }));
    assert.equal(register(f.home, "--check").status, 1);
    assert.equal(register(f.home).status, 0);
    const agy = readJson(f.files.agy);
    assert.deepEqual(agy.mine, { SessionStart: [half] });
    assert.equal(agy["herdr-resume"].PreInvocation.length, 1);
  } finally { f.cleanup(); }
});

test("register-hooks: 깨진 JSON은 종료코드 2이고 그 파일은 그대로, 나머지는 처리한다", { skip: !hasJq }, () => {
  const f = homeFixture();
  try {
    writeFileSync(f.files.codex, "{ not json");
    const r = register(f.home);
    assert.equal(r.status, 2);
    assert.equal(readFileSync(f.files.codex, "utf8"), "{ not json");
    assert.equal(readJson(f.files.claude).hooks.SessionStart.length, 2);
    assert.equal(register(f.home, "--check").status, 2);
  } finally { f.cleanup(); }
});

// ---- 설치 스크립트 연동 ----
function installFixture() {
  const t = tmp("herdr-resume-install-");
  mkdirSync(join(t.dir, ".config", "herdr-app"), { recursive: true });
  mkdirSync(join(t.dir, ".claude"), { recursive: true });
  writeFileSync(join(t.dir, ".claude", "settings.json"), "{}\n");
  return t;
}

function installer(home, ...args) {
  return spawnSync("sh", [INSTALLER, ...args], { env: { ...process.env, HEE_HERDR_TOOLS_HOME: home }, encoding: "utf8" });
}

const canInstall = hasJq && hasRsync;

test("install --only herdr-resume: 스크립트를 755로 복사하고 훅을 등록하며 status에 반영된다", { skip: !canInstall }, () => {
  const t = installFixture();
  try {
    const dst = join(t.dir, ".claude", "scripts", "herdr-resume.sh");
    let s = installer(t.dir, "status");
    assert.match(s.stdout, /\[홈에 없음\]\s+extensions\/herdr-resume\/herdr-resume\.sh/);
    assert.match(s.stdout, /herdr-resume 훅이 등록되지 않음/);
    const r = installer(t.dir, "install", "--only", "herdr-resume");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(dst, "utf8"), readFileSync(RESUME, "utf8"));
    assert.equal(statSync(dst).mode & 0o777, 0o755);
    assert.equal(readJson(join(t.dir, ".claude", "settings.json")).hooks.SessionStart.length, 1);
    assert.equal(register(t.dir, "--check").status, 0);
    s = installer(t.dir, "status");
    assert.doesNotMatch(s.stdout, /extensions\/herdr-resume|herdr-resume 훅/);
  } finally { t.cleanup(); }
});

test("install --no-register-hooks: 스크립트만 복사하고 훅은 등록하지 않는다", { skip: !canInstall }, () => {
  const t = installFixture();
  try {
    const r = installer(t.dir, "install", "--only", "herdr-resume", "--no-register-hooks");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(t.dir, ".claude", "scripts", "herdr-resume.sh")));
    assert.equal(readFileSync(join(t.dir, ".claude", "settings.json"), "utf8"), "{}\n");
    assert.equal(register(t.dir, "--check").status, 1);
  } finally { t.cleanup(); }
});

test("install --dry-run: 아무것도 쓰지 않는다", { skip: !canInstall }, () => {
  const t = installFixture();
  try {
    const r = installer(t.dir, "install", "--only", "herdr-resume", "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!existsSync(join(t.dir, ".claude", "scripts")));
    assert.equal(readFileSync(join(t.dir, ".claude", "settings.json"), "utf8"), "{}\n");
  } finally { t.cleanup(); }
});
