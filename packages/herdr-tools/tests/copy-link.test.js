import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COPY_ORIGIN, COPY_SCRIPT, copyCommand, parseCopyUrl, runCopyLink } from "../mods/copy-link/logic.js";

test("parseCopyUrl: 정상 session 및 text URL과 퍼센트 인코딩", () => {
  assert.deepEqual(
    parseCopyUrl(`${COPY_ORIGIN}/session/12345678-abcd-ef01-2345-6789abcdef01`),
    {
      kind: "session",
      text: "12345678-abcd-ef01-2345-6789abcdef01",
      title: "세션 ID 복사됨",
    },
  );

  assert.deepEqual(
    parseCopyUrl(`${COPY_ORIGIN}/session/hello%20world%2F123`),
    {
      kind: "session",
      text: "hello world/123",
      title: "세션 ID 복사됨",
    },
  );

  assert.deepEqual(
    parseCopyUrl(`${COPY_ORIGIN}/text/${encodeURIComponent("안녕 클립보드!\n둘째 줄")}`),
    {
      kind: "text",
      text: "안녕 클립보드!\n둘째 줄",
      title: "클립보드에 복사됨",
    },
  );
});

test("parseCopyUrl: 쿼리와 해시 제거 후 디코딩", () => {
  assert.deepEqual(
    parseCopyUrl(`${COPY_ORIGIN}/session/abc-123?from=statusline#top`),
    {
      kind: "session",
      text: "abc-123",
      title: "세션 ID 복사됨",
    },
  );

  assert.deepEqual(
    parseCopyUrl(`${COPY_ORIGIN}/text/hello#frag`),
    {
      kind: "text",
      text: "hello",
      title: "클립보드에 복사됨",
    },
  );

  assert.deepEqual(
    parseCopyUrl(`${COPY_ORIGIN}/text/hello?k=v`),
    {
      kind: "text",
      text: "hello",
      title: "클립보드에 복사됨",
    },
  );
});

test("parseCopyUrl: 다른 도메인/스킴, 알 수 없는 경로, 빈 값, 잘못된 인코딩, NUL, 비문자열은 null", () => {
  const invalidCases = [
    "http://copy.invalid/session/abc",
    "https://copy.invalid.example/session/abc",
    "https://example.invalid/session/abc",
    "file:///session/abc",
    `${COPY_ORIGIN}`,
    `${COPY_ORIGIN}/`,
    `${COPY_ORIGIN}/session`,
    `${COPY_ORIGIN}/session/`,
    `${COPY_ORIGIN}/text/`,
    `${COPY_ORIGIN}/session/?x=1#y`,
    `${COPY_ORIGIN}/other/abc`,
    `${COPY_ORIGIN}/session/%ZZ`,
    `${COPY_ORIGIN}/text/%E0%A4%A`,
    `${COPY_ORIGIN}/session/abc%00def`,
    `${COPY_ORIGIN}/text/%00`,
    "",
    null,
    undefined,
    123,
    {},
    [],
  ];

  for (const input of invalidCases) {
    assert.equal(parseCopyUrl(input), null, `expected null for ${String(input)}`);
  }
});

test("copyCommand: 반환 배열과 셸 파이프라인이 특수문자·공백·따옴표·개행을 그대로 전달한다", () => {
  const sample = "line1 'single' \"double\" $HOME `cmd` \\slash\n줄바꿈\t탭!";
  const [cmd, args] = copyCommand(sample);

  assert.equal(cmd, "/bin/sh");
  assert.deepEqual(args, ["-c", COPY_SCRIPT, "copy-link", sample]);

  // 실제 /usr/bin/pbcopy를 호출하지 않고 가짜 바이너리로 표준입력을 캡처해 사용자 클립보드 오염 방지
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "copy-link-"));
  const outFile = path.join(dir, "captured.txt");
  const fakePbcopy = path.join(dir, "fake-pbcopy");
  try {
    fs.writeFileSync(fakePbcopy, `#!/bin/sh\ncat > "${outFile}"\n`, { mode: 0o755 });
    const testScript = args[1].replace("/usr/bin/pbcopy", fakePbcopy);
    execFileSync(cmd, [args[0], testScript, args[2], args[3]], { encoding: "utf8" });

    assert.equal(fs.readFileSync(outFile, "utf8"), sample);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runCopyLink: 비-url 링크 또는 매칭되지 않는 URL이면 pass", async () => {
  let execCalls = 0;
  let notifyCalls = 0;
  const deps = {
    exec: async () => {
      execCalls += 1;
      return { code: 0, stdout: "", stderr: "" };
    },
    notify: () => {
      notifyCalls += 1;
    },
  };

  assert.equal(await runCopyLink(null, deps), "pass");
  assert.equal(await runCopyLink({ link: { kind: "file", path: "/tmp/demo" } }, deps), "pass");
  assert.equal(await runCopyLink({ link: { kind: "url", url: "https://example.invalid/session/1" } }, deps), "pass");
  assert.equal(await runCopyLink({ link: { kind: "url", raw: `${COPY_ORIGIN}/unknown/1` } }, deps), "pass");
  assert.equal(execCalls, 0);
  assert.equal(notifyCalls, 0);
});

test("runCopyLink: 정상 복사 시 exec 호출 및 success 알림 후 handled", async () => {
  const execLog = [];
  const notifyLog = [];
  const uuid = "12345678-abcd-ef01-2345-6789abcdef01";

  const res = await runCopyLink(
    { link: { kind: "url", url: `${COPY_ORIGIN}/session/${uuid}` } },
    {
      exec: async (cmd, args, opts) => {
        execLog.push({ cmd, args, opts });
        return { code: 0, stdout: "", stderr: "" };
      },
      notify: (n) => notifyLog.push(n),
    },
  );

  assert.equal(res, "handled");
  assert.deepEqual(execLog, [
    {
      cmd: "/bin/sh",
      args: ["-c", COPY_SCRIPT, "copy-link", uuid],
      opts: { timeout: 3000 },
    },
  ]);
  assert.deepEqual(notifyLog, [
    {
      title: "세션 ID 복사됨",
      body: uuid,
      level: "success",
      timeout: 2000,
    },
  ]);
});

test("runCopyLink: raw 폴백 및 text 경로 정상 복사", async () => {
  const notifyLog = [];
  const res = await runCopyLink(
    { link: { kind: "url", raw: `${COPY_ORIGIN}/text/hello%20clip` } },
    {
      exec: async () => ({ code: 0, stdout: "", stderr: "" }),
      notify: (n) => notifyLog.push(n),
    },
  );

  assert.equal(res, "handled");
  assert.deepEqual(notifyLog, [
    {
      title: "클립보드에 복사됨",
      body: "hello clip",
      level: "success",
      timeout: 2000,
    },
  ]);
});

test("runCopyLink: code !== 0 및 예외 발생 시 error 알림 후 handled", async () => {
  const notifyLog = [];

  const resFailCode = await runCopyLink(
    { link: { kind: "url", url: `${COPY_ORIGIN}/session/abc` } },
    {
      exec: async () => ({ code: 1, stdout: "", stderr: "pbcopy unavailable\n" }),
      notify: (n) => notifyLog.push(n),
    },
  );
  assert.equal(resFailCode, "handled");

  const resEmptyStderr = await runCopyLink(
    { link: { kind: "url", url: `${COPY_ORIGIN}/session/abc` } },
    {
      exec: async () => ({ code: 2, stdout: "", stderr: "   " }),
      notify: (n) => notifyLog.push(n),
    },
  );
  assert.equal(resEmptyStderr, "handled");

  const resThrow = await runCopyLink(
    { link: { kind: "url", url: `${COPY_ORIGIN}/text/abc` } },
    {
      exec: async () => {
        throw new Error("spawn failed");
      },
      notify: (n) => notifyLog.push(n),
    },
  );
  assert.equal(resThrow, "handled");

  assert.deepEqual(notifyLog, [
    {
      title: "클립보드 복사 실패",
      body: "pbcopy unavailable",
      level: "error",
    },
    {
      title: "클립보드 복사 실패",
      body: "pbcopy 실행에 실패했습니다",
      level: "error",
    },
    {
      title: "클립보드 복사 실패",
      body: "pbcopy 실행에 실패했습니다",
      level: "error",
    },
  ]);
});
