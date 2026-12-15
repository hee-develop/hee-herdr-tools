#!/bin/sh
# register-hooks: herdr-resume.sh 를 Claude Code, Codex, Antigravity CLI(agy)의 SessionStart 훅(agy는 PreInvocation도)으로 등록한다.
#   (인자 없음: 적용) | --dry-run: 바뀔 diff만 출력 | --check: 모두 등록돼 있으면 0, 필요하면 1
# 대상(각 에이전트 설정 폴더가 있을 때만 처리하고, 없으면 건너뜀):
#   claude: ~/.claude/settings.json              .hooks.SessionStart
#   codex:  ~/.codex/hooks.json                  .hooks.SessionStart
#   agy:    ~/.gemini/config/hooks.json          최상위 키 "herdr-resume" (SessionStart, PreInvocation)
# 이미 등록돼 있으면(경로가 ~/... 이든 절대경로든) 파일을 다시 쓰지 않는다. Codex 는 훅 내용 해시로 신뢰 상태를 관리하므로
# 불필요한 재작성을 피한다. 다른 훅·다른 키는 그대로 보존한다.
# 종료코드: 0 적용됨/이미 등록됨, 1 --check에서 등록 필요, 2 오류(JSON으로 읽히지 않는 파일 등)
set -eu

ROOT=${HEE_HERDR_TOOLS_HOME:-${HEE_TOOL_SETTINGS_HOME:-$HOME}}
SCRIPT=$ROOT/.claude/scripts/herdr-resume.sh
BACKUP_ROOT=$ROOT/.local/state/hee-herdr-tools/backup
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP=$BACKUP_ROOT/$STAMP
MODE=apply
NEEDED=0
ERRORS=0

die() { echo "오류: $*" >&2; exit 2; }
say() { echo "$*"; }

for a in "$@"; do
  case "$a" in
    --dry-run) MODE=dry ;;
    --check) MODE=check ;;
    -h|--help)
      echo "사용법: sh packages/herdr-tools/extensions/herdr-resume/register-hooks.sh [--dry-run|--check]"
      echo "  (없음)     Claude Code·Codex·Antigravity CLI 설정에 herdr-resume 훅을 등록 (적용 전 백업)"
      echo "  --dry-run  바뀔 diff만 출력하고 파일은 바꾸지 않음"
      echo "  --check    모두 등록돼 있으면 0, 등록이 필요하면 1, 오류면 2"
      echo "환경변수: HEE_HERDR_TOOLS_HOME 또는 HEE_TOOL_SETTINGS_HOME (기본 \$HOME)"
      exit 0 ;;
    *) die "알 수 없는 옵션: $a" ;;
  esac
done

command -v jq >/dev/null || die "jq가 필요합니다"

TMPDIR_=$(mktemp -d "${TMPDIR:-/tmp}/register-hooks.XXXXXX")
trap 'rm -rf "$TMPDIR_"' EXIT INT TERM

# 이미 등록됐는지 판단하는 정규식(command 문자열). 경로 부분은 따지지 않는다.
RE_CLAUDE='herdr-resume\.sh hook($| claude($|\s))'
RE_CODEX='herdr-resume\.sh hook codex($|\s)'
RE_AGY='herdr-resume\.sh hook agy($|\s)'

# registered <agent> <file> : 등록돼 있으면 0
registered() {
  case "$1" in
    claude) jq -e --arg re "$RE_CLAUDE" '[.. | objects | .command? | strings | select(test($re))] | length > 0' "$2" >/dev/null 2>&1 ;;
    codex) jq -e --arg re "$RE_CODEX" '[.. | objects | .command? | strings | select(test($re))] | length > 0' "$2" >/dev/null 2>&1 ;;
    agy) jq -e --arg re "$RE_AGY" '
        def m: [.. | objects | .command? | strings | select(test($re))] | length > 0;
        ([.[] | objects | .SessionStart // empty | m] | any) and ([.[] | objects | .PreInvocation // empty | m] | any)
      ' "$2" >/dev/null 2>&1 ;;
  esac
}

# build_new <agent> <in-json-file> <out-file> : 등록을 더한 JSON을 2칸 들여쓰기로 만든다. 실패하면 1
build_new() {
  case "$1" in
    claude)
      jq --arg cmd "$SCRIPT hook" '
        .hooks = ((.hooks // {}) | .SessionStart = ((.SessionStart // []) + [{hooks: [{type: "command", command: $cmd, timeout: 5}]}]))
      ' "$2" > "$3" ;;
    codex)
      jq --arg cmd "$SCRIPT hook codex" '
        .hooks = ((.hooks // {}) | .SessionStart = ((.SessionStart // []) + [{matcher: "", hooks: [{type: "command", command: $cmd, timeout: 10}]}]))
      ' "$2" > "$3" ;;
    agy)
      jq --arg cmd "$SCRIPT hook agy" '
        .["herdr-resume"] = {
          SessionStart: [{type: "command", command: $cmd, timeout: 10}],
          PreInvocation: [{type: "command", command: $cmd, timeout: 10}]
        }
      ' "$2" > "$3" ;;
  esac
}

# process <agent> <설정 폴더> <파일>
process() {
  agent=$1; dir=$2; file=$3
  if [ ! -d "$dir" ]; then
    say "건너뜀($agent): 설정 폴더 없음: $dir"
    return 0
  fi
  src=$TMPDIR_/$agent.src
  if [ -f "$file" ]; then
    if ! jq -e 'type == "object"' "$file" >/dev/null 2>&1; then
      echo "오류($agent): JSON 객체로 읽을 수 없어 고치지 않았습니다(파일 그대로): $file" >&2
      ERRORS=1
      return 0
    fi
    cp "$file" "$src"
    if registered "$agent" "$file"; then
      say "이미 등록됨($agent): $file"
      return 0
    fi
  else
    printf '{}\n' > "$src"
  fi
  new=$TMPDIR_/$agent.new
  if ! build_new "$agent" "$src" "$new"; then
    echo "오류($agent): 훅을 더할 수 없는 구조라 고치지 않았습니다(파일 그대로): $file" >&2
    ERRORS=1
    return 0
  fi
  NEEDED=1
  case "$MODE" in
    check) say "등록 필요($agent): $file" ;;
    dry)
      say "[dry-run] 적용할 변경($agent, 파일은 바꾸지 않음): $file"
      if [ -f "$file" ]; then diff -u "$file" "$new" || true; else diff -u /dev/null "$new" || true; fi
      ;;
    apply)
      if [ -f "$file" ]; then
        mkdir -p "$BACKUP/hooks/$agent"
        cp -p "$file" "$BACKUP/hooks/$agent/$(basename "$file")"
      fi
      mkdir -p "$(dirname "$file")"
      # 같은 폴더의 임시 파일에 쓰고 mv로 교체한다(원자적). 기존 파일이 있으면 권한을 이어받는다.
      tmp=$file.tmp.$$
      if [ -f "$file" ]; then cp -p "$file" "$tmp"; fi
      cat "$new" > "$tmp"
      mv -f "$tmp" "$file"
      say "등록 완료($agent): $file"
      if [ -f "$BACKUP/hooks/$agent/$(basename "$file")" ]; then say "백업: $BACKUP/hooks/$agent/$(basename "$file")"; fi
      ;;
  esac
}

if [ "$MODE" != check ] && [ ! -f "$SCRIPT" ]; then
  say "경고: $SCRIPT 가 없습니다. 훅은 등록하지만 동작하려면 스크립트를 먼저 설치하세요."
fi

process claude "$ROOT/.claude" "$ROOT/.claude/settings.json"
process codex "$ROOT/.codex" "$ROOT/.codex/hooks.json"
process agy "$ROOT/.gemini" "$ROOT/.gemini/config/hooks.json"

[ "$ERRORS" = 0 ] || exit 2
if [ "$MODE" = check ] && [ "$NEEDED" = 1 ]; then exit 1; fi
exit 0
