#!/bin/sh
# register-settings: ~/.gemini/antigravity-cli/settings.json 에 statusLine과 title 설정을 등록한다.
#   (인자 없음: 적용) | --dry-run: 바뀔 diff만 출력 | --check: 선택 항목이 모두 기대대로 등록돼 있으면 0, 필요하면 1
#   --only statusline|title[,...]: 지정한 항목만 확인/등록 (기본은 둘 다)
# 종료코드: 0 적용됨/이미 등록됨, 1 --check에서 등록 필요, 2 오류(잘못된 인자, jq 없음, JSON 객체가 아닌 파일 등)
set -eu

ROOT=${HEE_AGY_TOOLS_HOME:-${HEE_TOOL_SETTINGS_HOME:-$HOME}}
AGY_DIR=$ROOT/.gemini/antigravity-cli
SETTINGS=$AGY_DIR/settings.json
BACKUP_ROOT=$ROOT/.local/state/hee-tool-settings/agy-tools/backup
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP=$BACKUP_ROOT/$STAMP
MODE=apply
ONLY=
WANT_STATUSLINE=1
WANT_TITLE=1

die() { echo "오류: $*" >&2; exit 2; }
say() { echo "$*"; }

usage() {
  cat <<USAGE
사용법: sh packages/agy-tools/scripts/register-settings.sh [--dry-run|--check] [--only 이름[,이름...]]
  (없음)             settings.json 에 statusLine·title 설정을 등록 (적용 전 백업)
  --dry-run          바뀔 diff만 출력하고 파일은 바꾸지 않음
  --check            선택 항목이 모두 등록돼 있으면 0, 등록이 필요하면 1, 오류면 2
  --only 이름[,...]  statusline, title 중 선택 (미지정 시 둘 다)
  -h, --help         사용법 출력
환경변수: HEE_AGY_TOOLS_HOME 또는 HEE_TOOL_SETTINGS_HOME (기본 \$HOME)
USAGE
}

parse_only() {
  remaining=$1
  case "$remaining" in
    ""|,*|*,|*,,*) die "--only에는 쉼표로 구분한 항목 이름이 필요합니다" ;;
  esac
  WANT_STATUSLINE=0
  WANT_TITLE=0
  while [ -n "$remaining" ]; do
    name=${remaining%%,*}
    case "$name" in
      statusline) WANT_STATUSLINE=1 ;;
      title) WANT_TITLE=1 ;;
      *) die "알 수 없는 --only 항목: $name (가능: statusline, title)" ;;
    esac
    ONLY=${ONLY:+$ONLY,}$name
    case "$remaining" in
      *,*) remaining=${remaining#*,} ;;
      *) break ;;
    esac
  done
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) MODE=dry ;;
    --check) MODE=check ;;
    --only)
      [ "$#" -ge 2 ] && [ -z "$ONLY" ] || die "--only 이름[,이름...]을 한 번 지정하세요"
      parse_only "$2"
      shift
      ;;
    -h|--help) usage; exit 0 ;;
    *) die "알 수 없는 옵션: $1" ;;
  esac
  shift
done

command -v jq >/dev/null || die "jq가 필요합니다"

TMPDIR_=$(mktemp -d "${TMPDIR:-/tmp}/register-settings.XXXXXX")
trap 'rm -rf "$TMPDIR_"' EXIT INT TERM

is_registered() {
  case "$1" in
    statusline)
      jq -e --arg agy_dir "$AGY_DIR" '
        .statusLine | type == "object"
        and .type == "command"
        and (.command == "~/.gemini/antigravity-cli/statusline.sh" or .command == ($agy_dir + "/statusline.sh"))
        and .enabled == true
        and .stack_with_default == true
      ' "$2" >/dev/null 2>&1
      ;;
    title)
      jq -e --arg agy_dir "$AGY_DIR" '
        .title | type == "object"
        and .type == "command"
        and (.command == "~/.gemini/antigravity-cli/title.sh" or .command == ($agy_dir + "/title.sh"))
        and .enabled == true
      ' "$2" >/dev/null 2>&1
      ;;
  esac
}

SRC=$TMPDIR_/settings.src.json
if [ -f "$SETTINGS" ]; then
  if ! jq -e 'type == "object"' "$SETTINGS" >/dev/null 2>&1; then
    echo "오류: JSON 객체로 읽을 수 없어 고치지 않았습니다(파일 그대로): $SETTINGS" >&2
    exit 2
  fi
  cp "$SETTINGS" "$SRC"
else
  printf '{}\n' > "$SRC"
fi

NEED_STATUSLINE=0
NEED_TITLE=0
if [ "$WANT_STATUSLINE" = 1 ] && ! is_registered statusline "$SRC"; then
  NEED_STATUSLINE=1
fi
if [ "$WANT_TITLE" = 1 ] && ! is_registered title "$SRC"; then
  NEED_TITLE=1
fi

if [ "$NEED_STATUSLINE" = 0 ] && [ "$NEED_TITLE" = 0 ]; then
  say "이미 등록됨: $SETTINGS"
  exit 0
fi

if [ "$MODE" = check ]; then
  say "등록 필요: $SETTINGS"
  exit 1
fi

NEW=$TMPDIR_/settings.new.json
jq --argjson need_sl "$NEED_STATUSLINE" --argjson need_t "$NEED_TITLE" '
  (if $need_sl == 1 then
    .statusLine = {
      type: "command",
      command: "~/.gemini/antigravity-cli/statusline.sh",
      enabled: true,
      stack_with_default: true
    }
  else . end)
  | (if $need_t == 1 then
    .title = {
      type: "command",
      command: "~/.gemini/antigravity-cli/title.sh",
      enabled: true
    }
  else . end)
' "$SRC" > "$NEW"

case "$MODE" in
  dry)
    say "[dry-run] 적용할 변경(파일은 바꾸지 않음): $SETTINGS"
    if [ -f "$SETTINGS" ]; then
      diff -u "$SETTINGS" "$NEW" || true
    else
      diff -u /dev/null "$NEW" || true
    fi
    ;;
  apply)
    if [ -f "$SETTINGS" ]; then
      mkdir -p "$BACKUP"
      cp -p "$SETTINGS" "$BACKUP/settings.json"
    fi
    mkdir -p "$AGY_DIR"
    tmp=$SETTINGS.tmp.$$
    if [ -f "$SETTINGS" ]; then
      cp -p "$SETTINGS" "$tmp"
      cat "$NEW" > "$tmp"
    else
      cat "$NEW" > "$tmp"
      chmod 600 "$tmp"
    fi
    mv -f "$tmp" "$SETTINGS"
    say "등록 완료: $SETTINGS"
    if [ -f "$BACKUP/settings.json" ]; then
      say "백업: $BACKUP/settings.json"
    fi
    ;;
esac

exit 0
