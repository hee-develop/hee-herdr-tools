// system-notify의 순수 로직: 상태 전이 판정(알림·지우기)과 헬퍼 인자 조립. herdr 의존 없음.

export const MESSAGE = {
  blocked: "입력이 필요합니다 (Needs you)",
  done: "작업을 마쳤습니다",
};

// 시작 시점 상태 스냅샷: address -> status.
export const snapshot = (list) => new Map(list.map((a) => [a.address, a.status]));

// 알림 ID는 에이전트당 1개(같으면 교체). 올릴 때와 지울 때 같은 값을 써야 하므로 한 곳에 둔다.
export const notifyId = (address) => `herdr-${address}`;

// 이전 스냅샷(prev)과 현재 agents()를 비교한다.
// 알릴 대상: 상태가 바뀌었고(처음 보는 에이전트 포함) blocked/done이며 창이 비활성일 때.
// 지울 대상(toClear): 이전에 blocked/done(MESSAGE의 키)이었는데 지금은 MESSAGE에 없는 상태로
// 바뀌었거나 목록에서 사라진 에이전트. 사용자가 세션을 봐서(done은 보면 idle이 된다) 알림이
// 낡았다고 보는 것이며, 창 활성 여부와 무관하게 계산한다(포커스가 아니라 herdr 상태 기준).
// blocked <-> done은 지우기가 아니라 새 알림(같은 id라 교체)이므로 toClear에 넣지 않는다.
// 창이 활성이어도 next 스냅샷은 갱신된다. 반환: { next, toNotify, toClear }.
export function detectTransitions(prev, list, active) {
  const next = new Map();
  const toNotify = [];
  const toClear = [];
  for (const a of list) {
    next.set(a.address, a.status);
    const before = prev.get(a.address);
    if (MESSAGE[before] && !MESSAGE[a.status]) toClear.push(a.address);
    if (a.status === before || !MESSAGE[a.status] || active) continue;
    toNotify.push(a);
  }
  for (const [address, before] of prev) {
    if (MESSAGE[before] && !next.has(address)) toClear.push(address);
  }
  return { next, toNotify, toClear };
}

// 시작 시점 목록에서 알림 정리 대상을 가른다.
// tracked: blocked/done이라 알림이 남아 있을 수 있는 address(추적 대상 - 나중에 idle이 되면 지운다).
// stale: 그 외 에이전트의 address. 이전 mod 인스턴스나 Herdr 재시작 전에 올린 알림이 남았을 수
// 있으므로 시작할 때 한 번에 지운다(이 목록의 알림은 더는 맞지 않는다).
export function initialState(list) {
  const tracked = new Set();
  const stale = [];
  for (const a of list) {
    if (MESSAGE[a.status]) tracked.add(a.address);
    else stale.push(a.address);
  }
  return { tracked, stale };
}

// 헬퍼의 --remove 인자: 알림 id를 쉼표로 이어 넘긴다.
export const clearArgs = (addresses) => ["--remove", addresses.map(notifyId).join(",")];

// herdr-notify 헬퍼에 넘길 인자.
export function notifyArgs(a, herdrApp) {
  const name = a.program?.name || a.app || "agent";
  return [
    "--title", `${name} · ${MESSAGE[a.status]}`,
    "--subtitle", `${a.space_name} › ${a.tab_name}`,
    "--body", a.title || a.address,
    "--id", notifyId(a.address),
    "--thread", `herdr-space-${a.space}`,
    "--terminal", a.address,
    "--herdr-app", herdrApp,
  ];
}
