#!/bin/sh
# packages/herdr-tools/extensions/notify-helper/src/main.swift 를 빌드해 herdr-notify.app 번들을 만든다 (ad-hoc 서명).
# 사용법: sh packages/herdr-tools/extensions/notify-helper/build.sh [out_dir]   (기본: packages/herdr-tools/build)
# Herdr.icns 는 빌드 시점에 /Applications/Herdr.app 에서 복사한다(저장소에 포함하지 않음).
set -eu
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$SCRIPT_DIR/../.." && pwd)
OUT=${1:-$REPO/build}
APP=$OUT/herdr-notify.app
ICON_SRC=${HERDR_APP_BUNDLE:-/Applications/Herdr.app}/Contents/Resources/Herdr.icns

command -v swiftc >/dev/null || { echo "오류: swiftc 필요 (Xcode Command Line Tools)" >&2; exit 2; }
if [ -d "$APP" ]; then rm -r "${APP:?}"; fi
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
# 배포 타깃은 Info.plist 의 LSMinimumSystemVersion 에 맞춰 명시한다. 생략하면 swiftc 가 호스트 OS로
# 추정한 버전을 쓰는데, 툴체인이 OS보다 오래되면 실제보다 높은 버전(예: macOS 27 에서 28.0)을 잡는다.
# 그러면 LaunchServices 가 앱을 열지 못해(-10825) 알림 권한이 거부되고 알림이 오지 않는다.
MIN_OS=$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$SCRIPT_DIR/Info.plist")
swiftc -O -target "$(uname -m)-apple-macos$MIN_OS" "$SCRIPT_DIR/src/main.swift" -o "$APP/Contents/MacOS/herdr-notify"
cp "$SCRIPT_DIR/Info.plist" "$APP/Contents/Info.plist"
if [ -f "$ICON_SRC" ]; then
  cp "$ICON_SRC" "$APP/Contents/Resources/Herdr.icns"
else
  echo "경고: $ICON_SRC 없음 - 아이콘 없이 빌드합니다" >&2
fi
codesign --force --sign - "$APP"
codesign -v "$APP"
echo "빌드 완료: $APP"
