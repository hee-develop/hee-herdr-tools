import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { caffeinateArgs, parseStatus, fmtRemain, statusLabel, restartSeconds, menuHeight, MENU, DURATIONS, DISPLAY_SLEEP_NOW, START_SCRIPT, STOP_SCRIPT, STATUS_SCRIPT } from "../mods/keep-awake/logic.js";

const NOW = 1_800_000_000; // 초

test("caffeinateArgs: -i 항상, -d는 디스플레이 허용이 아닐 때, -t는 시간 제한일 때", () => {
  assert.deepEqual(caffeinateArgs({ seconds: 0, allowDisplaySleep: false }), ["-i", "-d"]);
  assert.deepEqual(caffeinateArgs({ seconds: 0, allowDisplaySleep: true }), ["-i"]);
  assert.deepEqual(caffeinateArgs({ seconds: 3600, allowDisplaySleep: false }), ["-i", "-d", "-t", "3600"]);
  assert.deepEqual(caffeinateArgs({ seconds: 90.4, allowDisplaySleep: true }), ["-i", "-t", "90"]);
});

test("parseStatus: 시간 제한, 무기한, 디스플레이 플래그", () => {
  assert.deepEqual(parseStatus(`123 ${NOW + 600} 0 99\ncaffeinate\n`, NOW), { pid: 123, until: NOW + 600, left: 600, allowDisplaySleep: false });
  assert.deepEqual(parseStatus("123 0 1 0\ncaffeinate\n", NOW), { pid: 123, until: null, left: null, allowDisplaySleep: true });
});

test("parseStatus: comm이 전체 경로여도 caffeinate로 인정", () => {
  assert.equal(parseStatus("5 0 0 0\n/usr/bin/caffeinate\n", NOW)?.pid, 5);
});

test("parseStatus: caffeinate가 아니거나 비었거나 만료/쓰레기면 null", () => {
  assert.equal(parseStatus("5 0 0 0\nzsh\n", NOW), null);
  assert.equal(parseStatus("5 0 0 0\n", NOW), null);
  assert.equal(parseStatus("", NOW), null);
  assert.equal(parseStatus(undefined, NOW), null);
  assert.equal(parseStatus(`5 ${NOW} 0 0\ncaffeinate\n`, NOW), null); // 경계: 끝나는 시각 <= now
  assert.equal(parseStatus(`5 ${NOW - 1} 0 0\ncaffeinate\n`, NOW), null);
  assert.equal(parseStatus("abc def\ncaffeinate\n", NOW), null);
  assert.equal(parseStatus("-3 0 0 0\ncaffeinate\n", NOW), null);
});

test("fmtRemain 경계", () => {
  const cases = [[null, "∞"], [0, "0m"], [-5, "0m"], [59, "1m"], [60, "1m"], [61, "2m"], [3600, "1h"], [3601, "1h 1m"], [9600, "2h 40m"]];
  for (const [left, want] of cases) assert.equal(fmtRemain(left), want, String(left));
});

test("statusLabel", () => {
  assert.equal(statusLabel(null), "잠자기 방지 꺼짐");
  assert.equal(statusLabel({ until: null, left: null }), "잠자기 방지 켜짐 · 무기한");
  assert.equal(statusLabel({ until: NOW + 600, left: 600 }), "잠자기 방지 켜짐 · 10m 남음");
});

test("restartSeconds: 남은 시간을 잇고 무기한은 0", () => {
  assert.equal(restartSeconds(null), 0);
  assert.equal(restartSeconds({ left: null }), 0);
  assert.equal(restartSeconds({ left: 600.4 }), 600);
  assert.equal(restartSeconds({ left: 0.2 }), 1);
});

test("menuHeight: 켜져 있으면 \"잠자기 방지 끄기\" 한 줄만큼 높다", () => {
  assert.equal(menuHeight(true) - menuHeight(false), MENU.item);
});

test("menuHeight: 꺼져 있을 때도 디스플레이 옵션과 \"지금 화면 끄기\" 두 줄이 있다", () => {
  assert.equal(menuHeight(false), MENU.pad * 2 + MENU.header + MENU.item * DURATIONS.length + MENU.divider + MENU.item * 2);
});

test("DISPLAY_SLEEP_NOW: pmset displaysleepnow", () => {
  assert.deepEqual(DISPLAY_SLEEP_NOW, ["/usr/bin/pmset", ["displaysleepnow"]]);
});

const canRun = process.platform === "darwin" && fs.existsSync("/usr/bin/caffeinate");

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitGone(pid) {
  for (let i = 0; i < 20 && alive(pid); i++) await sleep(50);
  return !alive(pid);
}
const sh = (script, ...args) => execFileSync("/bin/sh", ["-c", script, "keep-awake", ...args], { encoding: "utf8" });

test("통합: 시작 → 상태 → 재시작(교체) → 중지", { skip: !canRun }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keep-awake-"));
  const file = path.join(dir, "state", "keep-awake");
  const pids = [];
  try {
    const args = ["5", "0", ...caffeinateArgs({ seconds: 5, allowDisplaySleep: false })];
    const pid1 = Number(sh(START_SCRIPT, file, ...args).trim());
    pids.push(pid1);
    assert.ok(pid1 > 0 && alive(pid1));
    assert.equal(fs.readFileSync(file, "utf8").trim().split(" ").length, 4);

    const now = Date.now() / 1000;
    const st = parseStatus(sh(STATUS_SCRIPT, file), now);
    assert.ok(st, "활성 상태여야 한다");
    assert.equal(st.pid, pid1);
    assert.ok(Math.abs(st.until - (now + 5)) < 3);

    const pid2 = Number(sh(START_SCRIPT, file, ...args).trim());
    pids.push(pid2);
    assert.notEqual(pid2, pid1);
    assert.ok(await waitGone(pid1), "이전 caffeinate는 교체되어 끝나야 한다");
    assert.ok(alive(pid2));

    sh(STOP_SCRIPT, file);
    assert.ok(await waitGone(pid2), "중지 후 caffeinate가 없어야 한다");
    assert.equal(fs.existsSync(file), false);
    assert.equal(parseStatus(sh(STATUS_SCRIPT, file), Date.now() / 1000), null);
  } finally {
    for (const pid of pids) { try { process.kill(pid); } catch { /* 이미 종료 */ } }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
