// macOS 시스템 알림: 에이전트가 Needs you(blocked)가 되거나 완료(done)됐는데
// Herdr 창이 비활성이면 헬퍼 앱(herdr-notify)으로 알림을 띄운다. 클릭하면 Herdr를
// 앞으로 가져오고 그 에이전트로 이동한다. 사용자가 세션을 "읽어서" 상태가 blocked/done이
// 아니게 되거나(done은 보면 idle이 된다) 에이전트가 사라지면 그 알림을 알림센터에서 지운다
// (포커스가 아니라 herdr 상태 기준). 화면에는 아무것도 그리지 않는다
// (레이아웃의 0px 블록으로 살아 있기만 하면 된다).

import { View, div } from "gpui-kit";
import { agents, exec, home, window } from "herdr";
import { snapshot, detectTransitions, notifyArgs, clearArgs, initialState } from "./logic.js";

// 직접 만든 헬퍼 앱(~/.local/share/herdr-notify, 소스는 src/main.swift).
// terminal-notifier는 macOS의 threadIdentifier(알림센터에서 접히는 묶음)를 지원하지 않아
// space별 스택을 만들 수 없으므로 헬퍼가 대신 알림을 올린다.
// 알림 ID는 에이전트당 1개(같으면 교체), 묶음(thread)은 space 단위다.
const NOTIFIER_REL = ".local/share/herdr-notify/herdr-notify.app/Contents/MacOS/herdr-notify";

// 상태 감시 주기(ms). render만으로는 부족하다: 창이 가려지거나(다른 창·전체 화면·다른 Space)
// 최소화되거나 디스플레이가 꺼지면 Herdr가 프레임을 그리지 않아 render가 불리지 않는다.
// 그러면 전이를 놓쳤다가 창을 다시 볼 때 한꺼번에 알리게 된다. 타이머는 그동안에도 돈다
// (herdrdev/herdr-app#1320, 2026-11-24 화면 잠금 상태에서 실측).
const POLL_MS = 1000;

export default class SystemNotify extends View {
  init(_props, cx) {
    // 시작 시점의 상태는 알리지 않는다: 이후 바뀐 것만 알린다.
    const list = agents();
    this.prev = snapshot(list);
    this.herdrApp = `${home()}/.local/bin/herdr-app`;
    this.notifier = `${home()}/${NOTIFIER_REL}`;
    // 알림을 올렸을 수 있는 address. 이 안에 있는 것만 지우러 간다(불필요한 프로세스 생성 방지).
    // 시작할 때 이미 blocked/done인 에이전트는 이전 인스턴스가 올린 알림이 남아 있을 수 있어 추적한다.
    const { tracked, stale } = initialState(list);
    this.posted = tracked;
    // 헬퍼 호출 직렬화용 체인: 올리기와 지우기 순서가 뒤바뀌면(done 알림을 올리는 중에 바로 idle이
    // 되는 경우) 지운 알림이 다시 올라온다. 그래서 모든 호출을 이 프라미스 체인에 이어 붙인다.
    this.chain = Promise.resolve();
    // 그 외 에이전트의 알림은 이전 mod 인스턴스·Herdr 재시작에서 남은 것이므로 한 번에 지운다.
    if (stale.length > 0) this.run(clearArgs(stale), cx);
    cx.timer.every(POLL_MS, (cx) => this.check(cx));
  }

  // 타이머(창이 안 그려질 때도)와 render(창이 보일 때 즉시) 양쪽에서 부른다.
  // 같은 전이는 this.prev 스냅샷 덕분에 한 번만 알린다.
  check(cx) {
    // 창이 없을 때(herdr-app check 등)는 null이 온다: 비활성으로 본다.
    const active = window()?.active ?? false;
    const { next, toNotify, toClear } = detectTransitions(this.prev, agents(), active);
    for (const a of toNotify) {
      this.posted.add(a.address);
      this.run(notifyArgs(a, this.herdrApp), cx);
    }
    // 올린 적 있는 것만 지운다. 한 번의 헬퍼 호출로 모아서 지운다.
    const gone = toClear.filter((address) => this.posted.delete(address));
    if (gone.length > 0) this.run(clearArgs(gone), cx);
    this.prev = next;
  }

  // 헬퍼 호출을 체인 끝에 이어 붙인다. 실패해도 체인이 끊기지 않게 try/catch로 삼킨다.
  // cx.spawn은 호출 시점에 바로 걸고 체인 프라미스를 기다리게 한다(나중에 cx를 쓰지 않으려는 것).
  run(args, cx) {
    const p = this.chain.then(async () => {
      try {
        await exec(this.notifier, args, { timeout: 10000 });
      } catch (e) {
        console.log(`system-notify: ${e}`);
      }
    });
    this.chain = p;
    cx.spawn(() => p);
  }

  render(cx) {
    this.check(cx);
    return div().size(0);
  }
}
