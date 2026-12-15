#!/bin/bash
# herdr 터미널에서 실행 중인 에이전트(Claude Code, Codex, Copilot CLI, Antigravity CLI)를, 재부팅·코어 크래시 뒤
# 같은 세션·같은 실행 플래그로 자동으로 다시 띄우도록 등록합니다.
#
#   herdr-resume.sh hook [claude|codex|copilot|agy]   SessionStart 훅 (agy 는 PreInvocation 도) (stdin: 훅 입력 JSON, 기본값 claude)
#   herdr-resume.sh report <pid> <cwd> argv...    지정한 프로세스의 복원 명령을 직접 등록 (테스트용)
#   herdr-resume.sh plan <agent> <sid> -- argv... 해당 에이전트 argv 로 훅이 등록할 argv 를 한 줄에 하나씩 출력
#                                                 (등록하지 않고 건너뛸 경우 아무것도 출력하지 않음, tty 불필요)
#   herdr-resume.sh launch <agent> <sid> <bin> [플래그...]
#                                                 복원 시 core 가 실행하는 명령. 세션 기록이 있으면 재개 형태,
#                                                 없으면(메시지 없이 끝난 세션) 새 실행 형태로 exec 합니다.
#   herdr-resume.sh launch <bin> <sid>            (구형, 이미 등록된 터미널 호환용) claude 전용:
#                                                 기록이 있으면 `<bin> --resume <sid>`, 없으면 `<bin>`
#
# 에이전트별 현황 (2026-12-04 실측)
#   - claude: settings.json SessionStart 훅 `hook` 으로 등록합니다.
#   - codex: ~/.codex/hooks.json SessionStart 훅 `hook codex` 로 등록합니다. 공유 데몬(app-server)이 훅을 실행하면
#     어느 탭인지 알 수 없으므로 등록하지 않습니다(daemon_auto_start = false 여도 이미 떠 있는 데몬에는 붙음).
#   - copilot: 1.0.119 부터 스스로 OSC 7577 로 `copilot --resume=<id>` 를 등록하고 자식에게 토큰을 넘기지 않아,
#     이 스크립트의 copilot 처리는 쓰이지 않습니다(훅 미설치). 이때 실행 플래그는 복원되지 않습니다.
#   - agy(Antigravity CLI): ~/.gemini/config/hooks.json 의 SessionStart(새 대화·/clear)와 PreInvocation(`agy --conversation`
#     으로 재개하면 SessionStart 가 오지 않아서) 훅 `hook agy` 로 등록합니다. PreInvocation 은 모델 호출마다 오므로,
#     같은 agy 프로세스·같은 대화 ID 로 이미 등록했으면(표시 파일) 비싼 작업 없이 바로 끝냅니다.
#     agy 훅은 stdout 에 JSON 객체가 필요하므로 어떤 경로로 끝나든 `{}` 를 한 번 출력합니다.
#
# 동작
#   herdr-core 는 잃어버린 kept 터미널을 되살릴 때, 그 안의 프로그램이 OSC 7577
#   (Program Resume Protocol rev 0.5)로 등록해 둔 명령을 다시 실행합니다. 등록이 없으면 셸만 뜹니다.
#   이 훅은 세션이 시작·재개·/clear·compact 될 때마다 에이전트 프로세스 몫으로
#   `herdr-resume.sh launch <agent> <session_id> <bin> <유지할 플래그...>` 를 등록합니다.
#   세션 ID 가 바뀌면 다음 등록이 덮어씁니다.
#   정상 종료한 에이전트는 core 가 복원하지 않으므로 clear 는 보내지 않습니다
#   (규격상 SIGHUP·SIGTERM 으로 끝날 때 clear 를 보내면 안 되고, 종료 이유를 훅에서 가릴 수 없음).
#
# 실행 플래그 복원
#   - 에이전트의 정확한 argv 는 `hc get $HC_TERMINAL_ID --json` 의 .foreground.argv 에서 얻습니다
#     (.foreground.pid 가 에이전트 pid 와 같을 때만). 실패하면 `ps -ww -o args=` 를 공백으로 나눠 씁니다(손실 있음).
#   - 권한 우회 플래그(--dangerously-skip-permissions, --yolo, --allow-all 등)를 포함해 모든 플래그를
#     원래 순서대로 그대로 복원합니다(허용 목록·안전 필터 없음, 사용자 결정).
#   - 제거하는 것은 (a) 세션을 고르거나 이어가는 것(--resume, --continue, 세션 ID 등)과
#     (b) 초기 프롬프트(위치 인자, 프롬프트 값 옵션)뿐입니다. 재개할 때 프롬프트가 다시 전송되지 않게 하기 위함입니다.
#   - 위치 인자(프롬프트)와 옵션 값을 구분하려면 에이전트별로 "값을 받는 옵션" 표가 필요합니다
#     (아래 load_tables, 각 CLI 의 --help 에서 작성). 표에 없는 옵션은 값을 받지 않는 스위치로 취급하므로,
#     새 CLI 버전에서 값 옵션이 추가되면 그 값이 프롬프트로 오인되어 버려질 수 있습니다.
#
# 규칙
#   - herdr 터미널이 아니거나(HC_TERMINAL_ID·OSC7577_TOKEN 없음) 비대화형(-p/--print, codex exec 등)이면 아무것도 하지 않습니다.
#   - 훅 프로세스에는 제어 터미널이 없어 /dev/tty 를 쓸 수 없으므로, 에이전트 프로세스의 tty 장치에 직접 씁니다.
#   - 토큰은 명령줄 인자에 싣지 않습니다(printf 는 bash 내장).
#   - 시퀀스가 2048바이트 또는 argv 64개를 넘으면 유지할 플래그 없이 다시 등록합니다.
#   - 어떤 경우에도 stdout 에 아무것도 출력하지 않고(단, `hook agy` 는 `{}` 한 줄만 출력) exit 0 으로 끝납니다.
#
# 디버그: HERDR_RESUME_DRY_RUN=1 이면 hook/report 는 tty 에 쓰는 대신 등록할 내용을 stderr 로 출력하고(토큰·mac 제외),
#         launch 는 exec 대신 실행할 argv 를 한 줄에 하나씩 stderr 로 출력한 뒤 exit 0 합니다.
set -u

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

# 복원 실행기: 출력을 막지 않고 바로 에이전트로 바뀝니다.
if [ "${1:-}" = "launch" ]; then
  # 구형 형태 `launch <bin> <sid>` (인자 2개 이하)는 기존 동작을 그대로 유지합니다.
  if [ $# -le 3 ]; then
    bin=${2:-claude}
    sid=${3:-}
    if [ -n "$sid" ] && compgen -G "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/*/$sid.jsonl" >/dev/null; then
      argv=("$bin" --resume "$sid")
    else
      argv=("$bin")
    fi
  else
    # 신형 형태 `launch <agent> <sid> <bin> [플래그...]`
    agent=$2
    sid=$3
    bin=$4
    shift 4
    exists=0
    # sid 는 glob 에 들어가므로 안전한 문자일 때만 기록 존재를 확인합니다.
    case "$sid" in
      '' | *[!A-Za-z0-9._-]*) ;;
      *)
        case "$agent" in
          claude) compgen -G "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/*/$sid.jsonl" >/dev/null && exists=1 ;;
          codex) compgen -G "${CODEX_HOME:-$HOME/.codex}/sessions/*/*/*/rollout-*$sid.jsonl" >/dev/null && exists=1 ;;
          copilot) [ -d "${COPILOT_HOME:-$HOME/.copilot}/session-state/$sid" ] && exists=1 ;;
          agy) [ -f "$HOME/.gemini/antigravity-cli/conversations/$sid.db" ] && exists=1 ;;
        esac
        ;;
    esac
    if [ "$exists" = 1 ]; then
      case "$agent" in
        claude) argv=("$bin" ${@+"$@"} --resume "$sid") ;;
        codex) argv=("$bin" resume ${@+"$@"} "$sid") ;;
        copilot) argv=("$bin" ${@+"$@"} "--resume=$sid") ;;
        agy) argv=("$bin" ${@+"$@"} --conversation "$sid") ;;
        *) argv=("$bin" ${@+"$@"}) ;;
      esac
    else
      argv=("$bin" ${@+"$@"})
    fi
  fi
  if [ "${HERDR_RESUME_DRY_RUN:-}" = "1" ]; then
    printf '%s\n' "${argv[@]}" >&2
    exit 0
  fi
  exec "${argv[@]}"
fi

exec 3>&1 4>&2 1>/dev/null 2>/dev/null

AGENT_PID=""
AGENT_ARGV=()
P_KEPT=()
P_SKIP=0
P_PASS=0
REG=()
REG_BASE=()

# 단어 목록(앞뒤 공백 포함 문자열)에 항목이 있는지 확인합니다.
in_list() { case "$1" in *" $2 "*) return 0 ;; esac; return 1; }

# 에이전트별 옵션 표를 T_* 변수에 채웁니다. 모두 각 CLI 의 --help 에서 작성했습니다
# (claude 2.1.336, codex-cli 0.172.0, copilot 1.0.119, agy 1.5.28).
#   T_VAL    값을 정확히 1개 받는 옵션 (다음 단어를 무조건 값으로 소비)
#   T_VAR    값이 여러 개 올 수 있는 옵션(<x>...): 다음 단어부터 '-' 로 시작하지 않는 단어를 모두 소비
#   T_OPT    값이 선택인 옵션([x]): 다음 단어가 '-' 로 시작하지 않을 때만 소비
#   T_STRIP  제거할 옵션(세션 선택·이어가기, 초기 프롬프트). 값도 함께 제거
#   T_SKIP   있으면 등록하지 않는 옵션(비대화형)
#   T_SUBSKIP 첫 위치 인자가 이것이면 등록하지 않는 하위 명령(대화형 세션이 아님)
#   T_SUBPASS 첫 위치 인자가 이것이면 원래 argv 를 그대로 등록하는 하위 명령(세션 없음)
# 표에 없는 옵션은 값을 받지 않는 스위치로 취급합니다(새 버전에서 값 옵션이 늘면 오판 가능).
load_tables() {
  T_VAL="" T_VAR="" T_OPT="" T_STRIP="" T_SKIP="" T_SUBSKIP="" T_SUBPASS=""
  case "$1" in
    claude)
      T_VAL=" --agent --agents --append-system-prompt --append-system-prompt-file --autocompact --debug-file --effort --environment --fallback-model --input-format --json-schema --max-budget-usd --model -n --name --output-format --permission-mode --permission-prompt-tool --permission-prompts --plugin-dir --plugin-url --remote-control-session-name-prefix --session-id --setting-sources --settings --system-prompt --system-prompt-file --system-prompt-snapshot "
      T_VAR=" --add-dir --allowedTools --allowed-tools --betas --disallowedTools --disallowed-tools --file --mcp-config --tools "
      T_OPT=" --cloud -d --debug --from-pr --prompt-suggestions -r --resume --remote-control --teleport -w --worktree "
      T_STRIP=" -r --resume -c --continue --session-id --fork-session --from-pr --teleport "
      T_SKIP=" -p --print "
      T_SUBPASS=" agents "
      ;;
    codex)
      # codex 와 codex resume/fork 가 받는 옵션은 --last --all --include-non-interactive 를 빼면 같습니다.
      T_VAL=" -c --config --enable --disable --remote --remote-auth-token-env -m --model --local-provider -p --profile -s --sandbox -C --cd --add-dir -a --ask-for-approval "
      T_VAR=" -i --image "
      # --include-non-interactive 는 resume/fork 에만 있어 새 실행 형태에서는 오류가 되므로 함께 제거합니다.
      T_STRIP=" --last --all --include-non-interactive "
      T_SUBPASS=" agents "
      T_SUBSKIP=" exec e review login logout mcp plugin app-server remote-control app completion update doctor sandbox debug apply a queue archive delete migrate-rollouts migrate-nfs-db unarchive cloud exec-server features help "
      ;;
    copilot)
      T_VAL=" --add-dir --add-github-mcp-tool --add-github-mcp-toolset --additional-mcp-config --agent --attachment --auto-tier -C --choice --context --decision --disable-mcp-server --dynamic-retrieval --enable-mcp-server --extension-sdk-path -i --interactive --log-dir --log-level --max-ai-credits --max-autopilot-continues --mcp-github-auth --mode --model -n --name --output-format --plugin-dir -p --prompt --reasoning-effort --session-id --stream --usage-output-file "
      T_VAR=" --allow-tool --allow-url --available-tools --deny-tool --deny-url --excluded-tools --secret-env-vars "
      T_OPT=" --bash-env --connect --mouse -r --resume --share "
      T_STRIP=" --resume -r --continue -i --interactive --session-id --connect "
      T_SKIP=" -p --prompt --acp "
      T_SUBSKIP=" app login help init config update version workflow sessions memories plugin mcp skill instruction lsp sandbox completion "
      ;;
    agy)
      # Go flag 방식이라 -model 과 --model 이 같고(parse_flags 에서 처리), 첫 위치 인자 뒤는 모두 위치 인자입니다.
      T_VAL=" --add-dir --agent --conversation --effort -i --input-format --json-schema --log-file --mode --model --output-format -p --print --print-timeout --project --prompt --prompt-interactive -r --resume --settings "
      # 세션 선택·초기 프롬프트, 그리고 재개할 때 새 프로젝트를 또 만들지 않도록 --new-project 도 제거합니다.
      T_STRIP=" -c --continue --conversation -r --resume -i --prompt-interactive --new-project "
      T_SKIP=" -p --print --prompt "
      T_SUBSKIP=" acp agent agents changelog conversations help install login logout mcp mic-serve models plugin plugins remote-control update usage "
      ;;
  esac
}

# parse_flags <agent> <argv...>  (argv[0] 은 실행 파일이므로 건너뜁니다)
# 결과: P_KEPT(유지할 플래그), P_SKIP(1 이면 등록 안 함), P_PASS(1 이면 원래 argv 그대로 등록)
parse_flags() {
  local agent=$1 a name strip npos=0 dd=0 attached
  shift
  [ $# -ge 1 ] && shift
  load_tables "$agent"
  P_KEPT=()
  P_SKIP=0
  P_PASS=0
  local grab=()
  while [ $# -gt 0 ]; do
    a=$1
    shift
    [ "$dd" = 1 ] && continue
    attached=0
    case "$a" in
      --) dd=1 ; continue ;;
      --*=*) name=${a%%=*}; attached=1 ;;
      --*) name=$a ;;
      -?) name=$a ;;
      -?*)
        if [ "$agent" = agy ]; then
          # Go flag: 대시 하나여도 두 글자를 넘으면 --이름 과 같은 옵션입니다(-model x, -model=x).
          case "$a" in *=*) name=-${a%%=*}; attached=1 ;; *) name=-$a ;; esac
        else
          name=${a:0:2}; attached=1
        fi
        ;;
      *)
        # 위치 인자: 첫 번째는 하위 명령일 수 있고, 나머지는 모두 프롬프트(또는 세션 ID)로 보고 버립니다.
        npos=$((npos + 1))
        if [ "$npos" -eq 1 ]; then
          in_list "$T_SUBPASS" "$a" && P_PASS=1
          in_list "$T_SUBSKIP" "$a" && P_SKIP=1
        fi
        # agy(Go flag)는 첫 위치 인자 뒤를 옵션으로 해석하지 않으므로 나머지는 모두 버립니다.
        [ "$agent" = agy ] && dd=1
        continue
        ;;
    esac
    # -nfoo 처럼 값이 붙은 단축 옵션이나 -vc 같은 스위치 묶음은 첫 두 글자로 판별하고 추가로 소비하지 않습니다.
    in_list "$T_SKIP" "$name" && P_SKIP=1
    strip=0
    in_list "$T_STRIP" "$name" && strip=1
    grab=()
    if [ "$attached" = 0 ]; then
      if in_list "$T_VAL" "$name"; then
        if [ $# -gt 0 ]; then grab+=("$1"); shift; fi
      elif in_list "$T_VAR" "$name"; then
        while [ $# -gt 0 ]; do
          case "$1" in -*) break ;; esac
          grab+=("$1")
          shift
        done
      elif in_list "$T_OPT" "$name"; then
        if [ $# -gt 0 ]; then
          case "$1" in -*) ;; *) grab+=("$1"); shift ;; esac
        fi
      fi
    fi
    [ "$strip" = 1 ] || P_KEPT+=("$a" ${grab[@]+"${grab[@]}"})
  done
  [ "$P_SKIP" = 0 ]
}

# build_reg <agent> <sid> <argv...>
# 훅이 등록할 argv 를 REG 에, 유지 플래그 없는 축소판을 REG_BASE 에 채웁니다. 등록하지 않을 때는 1 을 반환합니다.
build_reg() {
  local agent=$1 sid=$2 bin
  shift 2
  [ $# -ge 1 ] || return 1
  case "$1" in
    /*) bin=$1 ;;
    *)
      # 복원할 때 PATH 에 없을 수 있으므로 절대 경로로 등록합니다(버전 업데이트를 따라가도록 심볼릭 링크는 풀지 않음).
      bin=$(command -v "$agent" 2>/dev/null)
      case "$bin" in /*) ;; *) bin=$agent ;; esac
      ;;
  esac
  parse_flags "$agent" "$@" || return 1
  if [ "$P_PASS" = 1 ]; then
    # 대화 세션이 아닌 하위 명령(예: claude agents)은 같은 명령을 그대로 다시 띄웁니다.
    REG=("$bin" "${@:2}")
    REG_BASE=()
    return 0
  fi
  [ -n "$sid" ] || return 1
  REG_BASE=("$SELF" launch "$agent" "$sid" "$bin")
  REG=("${REG_BASE[@]}" ${P_KEPT[@]+"${P_KEPT[@]}"})
  return 0
}

# 부모를 거슬러 올라가 tty 가 있는 대화형 에이전트 프로세스를 찾습니다.
find_agent() {
  local agent=$1 p=$PPID first tty
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null || return 1
    # 이름은 ps comm(16자에서 잘림) 대신 실행 인자의 첫 단어로 비교합니다.
    first=$(ps -ww -o args= -p "$p" 2>/dev/null)
    first=${first%% *}
    if [ "${first##*/}" = "$agent" ]; then
      tty=$(ps -o tty= -p "$p" 2>/dev/null | tr -d ' ')
      # tty 가 없는 같은 이름의 프로세스(codex app-server 데몬 등)를 먼저 만나면 등록을 포기합니다.
      # 데몬이 훅을 실행하면 그 위의 조상은 데몬을 띄운 다른 탭의 에이전트라서 엉뚱한 탭에 등록되기 때문입니다.
      case "$tty" in '' | '??') return 1 ;; *) AGENT_PID=$p; return 0 ;; esac
    fi
    p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
  done
  return 1
}

# 에이전트의 argv 를 AGENT_ARGV 에 채웁니다. herdr-core 의 정확한 argv 를 우선 쓰고, 실패하면 ps 로 대체합니다.
get_agent_argv() {
  local pid=$1 hc_bin json fpid x
  AGENT_ARGV=()
  hc_bin=$(command -v hc 2>/dev/null)
  [ -n "$hc_bin" ] || { [ -x "$HOME/.local/bin/hc" ] && hc_bin=$HOME/.local/bin/hc; }
  if [ -n "$hc_bin" ] && [ -n "${HC_TERMINAL_ID:-}" ]; then
    json=$("$hc_bin" get "$HC_TERMINAL_ID" --json 2>/dev/null)
    fpid=$(jq -r '.foreground.pid // empty' <<<"$json" 2>/dev/null)
    if [ -n "$fpid" ] && [ "$fpid" = "$pid" ]; then
      while IFS= read -r -d '' x; do
        AGENT_ARGV+=("$x")
      done < <(jq -j '.foreground.argv[]? | tostring + "\u0000"' <<<"$json" 2>/dev/null)
    fi
  fi
  if [ ${#AGENT_ARGV[@]} -eq 0 ]; then
    # 공백으로 나뉘어 정확하지 않지만, 플래그·하위 명령 판별에는 충분합니다.
    read -r -a AGENT_ARGV <<<"$(ps -ww -o args= -p "$pid" 2>/dev/null)"
  fi
  [ ${#AGENT_ARGV[@]} -ge 1 ]
}

b64() { printf '%s' "$1" | base64 | tr -d '\n'; }

# report <pid> <cwd> argv...   (크기 초과로 등록하지 못하면 3 을 반환)
report() {
  local pid=$1 cwd=$2
  shift 2
  [ $# -ge 1 ] || return 1
  [ $# -le 64 ] || return 3
  [ -n "${OSC7577_TOKEN:-}" ] || return 1

  local tty
  tty=$(ps -o tty= -p "$pid" 2>/dev/null | tr -d ' ')
  case "$tty" in '' | '??') return 1 ;; esac
  tty="/dev/$tty"
  [ -w "$tty" ] || return 1

  local a argv_b64="" body mac seq
  for a in "$@"; do
    argv_b64="${argv_b64:+$argv_b64,}$(b64 "$a")"
  done
  body="pid=$pid:time=$(date +%s):argv=$argv_b64"
  case "$cwd" in /*) body="$body:cwd=$(b64 "$cwd")" ;; esac
  mac=$(printf '%s:%s' "$body" "$OSC7577_TOKEN" | shasum -a 256 | cut -c1-64)
  [ ${#mac} -eq 64 ] || return 1
  seq=$(printf '\033]7577;%s:mac=%s\033\\' "$body" "$mac")
  [ ${#seq} -le 2048 ] || return 3

  if [ "${HERDR_RESUME_DRY_RUN:-}" = "1" ]; then
    printf 'DRY-RUN tty=%s pid=%s cwd=%s argv=%s\n' "$tty" "$pid" "$cwd" "$*" >&4
    return 0
  fi
  printf '%s' "$seq" >"$tty"
}

hook() {
  local agent=${1:-claude}
  case "$agent" in claude | codex | copilot | agy) ;; *) return 0 ;; esac
  [ -n "${HC_TERMINAL_ID:-}" ] && [ -n "${OSC7577_TOKEN:-}" ] || return 0
  if [ "$agent" = claude ]; then
    [ "${CLAUDE_CODE_ENTRYPOINT:-cli}" = "cli" ] || return 0
  fi
  command -v jq >/dev/null 2>&1 || return 0

  # stdin 을 먼저 읽습니다(agy 는 find_agent 전에 중복 등록을 걸러야 함. 다른 에이전트는 순서가 결과에 영향 없음).
  local input sid cwd rc mdir="" mname=""
  input=$(cat) || return 0
  if [ "$agent" = agy ]; then
    # agy 훅 입력은 camelCase 입니다.
    sid=$(jq -r '.conversationId // empty' <<<"$input" 2>/dev/null)
    cwd=$(jq -r '.cwd // empty' <<<"$input" 2>/dev/null)
    # PreInvocation 은 모델 호출마다 오므로, 같은 agy 프로세스($PPID)가 같은 대화로 이미 등록했으면 바로 끝냅니다.
    mdir="${TMPDIR:-/tmp}/herdr-resume"
    mname="agy-${HC_TERMINAL_ID//[!A-Za-z0-9._-]/_}-"
    if [ -n "$sid" ]; then
      local prev=""
      IFS= read -r prev <"$mdir/$mname$PPID" || true
      [ "$prev" = "$sid" ] && return 0
    fi
  else
    sid=$(jq -r '.session_id // empty' <<<"$input" 2>/dev/null)
    cwd=$(jq -r '.cwd // empty' <<<"$input" 2>/dev/null)
  fi
  find_agent "$agent" || return 0
  get_agent_argv "$AGENT_PID" || return 0

  [ -n "$cwd" ] || cwd=$(lsof -a -d cwd -p "$AGENT_PID" -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)
  # codex 는 시작할 때 내부 메모리 정리 세션(cwd 가 ~/.codex/memories)도 같은 프로세스에서 SessionStart 를 보냅니다.
  # 이것이 사용자 세션 등록을 덮어쓰지 않도록 codex 설정 폴더 안에서 시작된 세션은 건너뜁니다.
  if [ "$agent" = codex ]; then
    case "$cwd" in "${CODEX_HOME:-$HOME/.codex}" | "${CODEX_HOME:-$HOME/.codex}"/*) return 0 ;; esac
  fi

  build_reg "$agent" "$sid" "${AGENT_ARGV[@]}" || return 0
  report "$AGENT_PID" "$cwd" "${REG[@]}"
  rc=$?
  # 시퀀스가 2048바이트 또는 argv 64개를 넘으면 유지할 플래그 없이 다시 등록합니다.
  if [ "$rc" -eq 3 ] && [ ${#REG_BASE[@]} -gt 0 ]; then
    report "$AGENT_PID" "$cwd" "${REG_BASE[@]}"
    rc=$?
  fi
  # agy: 등록에 성공했을 때만 표시 파일(내용은 대화 ID)을 남기고, 7일 넘은 표시 파일은 지웁니다.
  if [ "$agent" = agy ] && [ "$rc" -eq 0 ] && [ -n "$sid" ] && [ "${HERDR_RESUME_DRY_RUN:-}" != "1" ]; then
    (umask 077; mkdir -p "$mdir") && chmod 700 "$mdir" 2>/dev/null
    find "$mdir" -type f -name 'agy-*' -mtime +7 -delete 2>/dev/null || true
    printf '%s\n' "$sid" >"$mdir/$mname$AGENT_PID" 2>/dev/null || true
  fi
  return 0
}

case "${1:-}" in
  hook)
    hook "${2:-claude}"
    # agy 훅은 stdout 에 JSON 객체가 있어야 하므로 어떤 경로로 끝나든 원래 stdout(fd 3)에 한 번만 출력합니다.
    [ "${2:-claude}" = agy ] && printf '{}\n' >&3
    ;;
  report)
    shift
    [ $# -ge 3 ] && report "$@"
    ;;
  plan)
    # plan <agent> <sid> -- argv...
    if [ $# -ge 5 ] && [ "$4" = "--" ]; then
      case "$2" in
        claude | codex | copilot | agy)
          agent=$2
          sid=$3
          shift 4
          if build_reg "$agent" "$sid" "$@"; then
            printf '%s\n' "${REG[@]}" >&3
          fi
          ;;
      esac
    fi
    ;;
esac
exit 0
