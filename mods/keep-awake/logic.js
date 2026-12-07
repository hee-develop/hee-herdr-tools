// keep-awake의 순수 로직: caffeinate 시작·중지·상태 스크립트, 상태 파서, 포맷터. herdr·gpui 의존 없음.

// 상태 파일(home() 기준). 한 줄: "<caffeinate pid> <끝나는 시각(초), 0이면 무기한> <디스플레이 꺼짐 허용 0|1> <묶인 Herdr pid, 0이면 없음>".
// 두 창(두 Herdr 프로세스)이 같은 파일을 읽으므로 어느 창에서 켜도 양쪽 버튼이 같은 상태를 보여 준다.
export const STATE_REL = "/.local/state/hee-herdr-tools/keep-awake";

// 우클릭 메뉴의 시간 선택지. seconds 0은 무기한.
export const DURATIONS = [
  { label: "1시간", seconds: 3600 },
  { label: "2시간", seconds: 7200 },
  { label: "4시간", seconds: 14400 },
  { label: "무기한", seconds: 0 },
];

// caffeinate 플래그: -i(유휴 잠자기 방지)는 항상, -d(디스플레이 잠자기 방지)는 허용하지 않을 때만, -t는 시간 제한이 있을 때만.
export function caffeinateArgs({ seconds, allowDisplaySleep }) {
  const args = ["-i"];
  if (!allowDisplaySleep) args.push("-d");
  if (seconds > 0) args.push("-t", String(Math.round(seconds)));
  return args;
}

// 우리가 띄운 caffeinate만 끈다: 상태 파일의 pid가 지금도 caffeinate일 때만 kill(pid 재사용 대비).
const KILL_OLD = `if [ -f "$f" ]; then
  old=$(cut -d' ' -f1 "$f")
  case "$(ps -o comm= -p "$old" 2>/dev/null)" in *caffeinate) kill "$old" 2>/dev/null ;; esac
fi`;

// sh -c START keep-awake <상태 파일> <초> <디스플레이 허용 0|1> <caffeinate 플래그...>
// 부모 프로세스를 거슬러 올라가 Herdr 앱을 찾으면 -w로 묶어 Herdr가 끝날 때 함께 끝나게 한다(못 찾으면 -t 또는 직접 끄기까지 유지).
export const START_SCRIPT = `f=$1; secs=$2; allow=$3; shift 3
mkdir -p "$(dirname "$f")"
${KILL_OLD}
owner=$PPID
while [ "\${owner:-1}" -gt 1 ]; do
  case "$(ps -o comm= -p "$owner" 2>/dev/null)" in */Herdr|Herdr) break ;; esac
  owner=$(ps -o ppid= -p "$owner" 2>/dev/null | tr -d ' ')
done
if [ "\${owner:-1}" -gt 1 ]; then set -- "$@" -w "$owner"; else owner=0; fi
/usr/bin/caffeinate "$@" </dev/null >/dev/null 2>&1 &
pid=$!
now=$(date +%s)
until=0
if [ "$secs" -gt 0 ]; then until=$((now + secs)); fi
printf '%s %s %s %s\\n' "$pid" "$until" "$allow" "$owner" > "$f.tmp" && mv "$f.tmp" "$f"
echo "$pid"`;

// sh -c STOP keep-awake <상태 파일>
export const STOP_SCRIPT = `f=$1
${KILL_OLD}
rm -f "$f"`;

// sh -c STATUS keep-awake <상태 파일>: 상태 줄과, 그 pid의 현재 프로세스 이름(없으면 빈 줄).
export const STATUS_SCRIPT = `f=$1
[ -f "$f" ] || exit 0
IFS= read -r line < "$f" || true
echo "$line"
ps -o comm= -p "\${line%% *}" 2>/dev/null || true`;

// STATUS 출력 파서. 켜져 있으면 { pid, until(초|null), left(초|null), allowDisplaySleep }, 꺼져 있으면 null.
// 상태 파일이 남아 있어도 pid가 caffeinate가 아니거나(Herdr 종료·직접 kill) 끝나는 시각이 지났으면 꺼진 것으로 본다.
export function parseStatus(out, nowSec) {
  const [line = "", comm = ""] = String(out ?? "").split("\n");
  const [pid, until, allow] = line.trim().split(/\s+/).map(Number);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (!/(^|\/)caffeinate$/.test(comm.trim())) return null;
  const end = Number.isFinite(until) && until > 0 ? until : null;
  if (end != null && end <= nowSec) return null;
  return { pid, until: end, left: end != null ? end - nowSec : null, allowDisplaySleep: allow === 1 };
}

// 남은 시간: 무기한 "∞", 그 외 분 단위 올림으로 "42m", "1h", "2h 40m". 0초 이하는 "0m".
export function fmtRemain(left) {
  if (left == null) return "∞";
  const m = Math.ceil(Math.max(0, left) / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

// 버튼 툴팁과 메뉴 머리말에 쓰는 상태 문장.
export function statusLabel(state) {
  if (!state) return "잠자기 방지 꺼짐";
  return state.until == null ? "잠자기 방지 켜짐 · 무기한" : `잠자기 방지 켜짐 · ${fmtRemain(state.left)} 남음`;
}

// 디스플레이 옵션을 바꿀 때 다시 시작할 길이: 남은 시간을 이어 가고, 무기한은 무기한(0).
export function restartSeconds(state) {
  return state?.left != null ? Math.max(1, Math.round(state.left)) : 0;
}

// 메뉴 팝업 높이(px): 바깥 여백 + 머리말 + 시간 선택지 + 구분선 + 디스플레이 옵션 + "지금 화면 끄기" (+ 켜져 있으면 "잠자기 방지 끄기").
// "지금 화면 끄기": 잠자기 방지 상태와 상관없이 디스플레이만 바로 재운다(관리자 권한 불필요).
export const DISPLAY_SLEEP_NOW = ["/usr/bin/pmset", ["displaysleepnow"]];

export const MENU = { pad: 6, header: 22, item: 26, divider: 9 };
export function menuHeight(active) {
  return MENU.pad * 2 + MENU.header + MENU.item * DURATIONS.length + MENU.divider + MENU.item * (active ? 3 : 2);
}
