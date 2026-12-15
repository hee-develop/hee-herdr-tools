#!/bin/sh
# mod·레이아웃을 시험할 개발용 Herdr 창을 포커스를 뺏지 않고 숨긴 채로 띄운다.
#
#   sh packages/herdr-tools/dev/dev-window.sh start <폴더>   띄우고 숨긴다
#   sh packages/herdr-tools/dev/dev-window.sh stop <폴더>    그 창과 코어 세션만 끝낸다
#
# <폴더>는 개발 전용 홈이다. 설정은 <폴더>/.config/herdr-app에 두고, 코어 세션도 따로 쓴다.
# 같은 폴더를 HEE_HERDR_TOOLS_HOME으로 주면 install이 여기에 설치한다.
#
# Herdr 실행 파일을 직접 실행하면 앱이 스스로 앞으로 나와 포커스를 가져가므로 `open -g`로 띄운다.
# Herdr는 `open -j`(숨긴 채 실행)를 무시하고, `app.hide`는 비활성 창에 듣지 않는다.
# 그래서 창이 뜨자마자 macOS API로 숨긴다. 숨긴 창에도 herdr-app do·shot이 동작한다.
set -eu

die() { echo "오류: $*" >&2; exit 1; }

[ $# -eq 2 ] || { sed -n '2,8s/^# \{0,1\}//p' "$0" >&2; exit 2; }
CMD=$1
case $CMD in start|stop) ;; *) die "모르는 명령: $CMD" ;; esac
[ "$CMD" = stop ] || mkdir -p "$2"
ROOT=$(cd "$2" && pwd -P) || die "폴더가 없습니다: $2"
[ "$ROOT" != "$(cd "$HOME" && pwd -P)" ] || die "실제 홈은 쓸 수 없습니다"

APP=/Applications/Herdr.app
APP_HOME=$ROOT/.config/herdr-app
SESSION=dev-$(printf %s "$ROOT" | cksum | cut -d' ' -f1)

# 이 개발 홈으로 실행된 Herdr의 pid. 다른 Herdr 창은 고르지 않는다.
dev_pid() {
  for p in $(pgrep -x Herdr); do
    if ps -Eww -o command= -p "$p" 2>/dev/null | grep -qF " HERDR_APP_HOME=$APP_HOME "; then
      echo "$p"
      return
    fi
  done
}

# 창이 떠서 숨겨질 때까지 숨기기를 되풀이한다. 창이 뜨기 전에는 숨겨지지 않는다.
hide() {
  osascript -l JavaScript - "$1" <<'JS'
ObjC.import("AppKit");
function run([pid]) {
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(pid));
  const end = Date.now() + 15000;
  let hiddenAt = 0;
  while (Date.now() < end) {
    if (!app.hidden) { hiddenAt = 0; app.hide; }
    else if (!hiddenAt) hiddenAt = Date.now();
    else if (Date.now() - hiddenAt > 500) return "hidden";
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.02));
  }
  return "visible";
}
JS
}

start() {
  [ -z "$(dev_pid)" ] || die "이미 떠 있습니다: $ROOT"
  mkdir -p "$APP_HOME"
  # 첫 실행의 환영 창이 화면을 가리지 않게 한다.
  [ -f "$APP_HOME/shared.json" ] || echo '{"frame.welcomed":"finished"}' > "$APP_HOME/shared.json"
  open -n -g -a "$APP" --env HC_SESSION="$SESSION" --env HERDR_APP_HOME="$APP_HOME"

  pid=
  i=0
  while [ -z "$pid" ]; do
    i=$((i + 1))
    [ $i -le 100 ] || die "Herdr가 뜨지 않았습니다"
    sleep 0.05
    pid=$(dev_pid)
  done
  [ "$(hide "$pid")" = hidden ] || echo "주의: 창을 숨기지 못했습니다(포커스는 가져가지 않습니다)" >&2

  i=0
  until HERDR_APP_HOME="$APP_HOME" herdr-app status >/dev/null 2>&1; do
    i=$((i + 1))
    [ $i -le 50 ] || die "herdr-app이 응답하지 않습니다"
    sleep 0.2
  done
  echo "export HERDR_APP_HOME='$APP_HOME' HC_SESSION='$SESSION'"
}

stop() {
  pid=$(dev_pid)
  if [ -n "$pid" ]; then
    HERDR_APP_HOME="$APP_HOME" herdr-app do app.quit >/dev/null || kill "$pid"
    i=0
    while kill -0 "$pid" 2>/dev/null; do
      i=$((i + 1))
      [ $i -le 50 ] || die "Herdr(pid $pid)가 끝나지 않습니다"
      sleep 0.2
    done
  fi
  HC_SESSION="$SESSION" hc server stop
}

$CMD
