# title

Antigravity CLI(`agy`) 실행 중 터미널 탭 제목(OSC 1)과 상태줄 제목 문자열을 실시간 대화 제목에 맞춰 갱신하는 스크립트입니다.

## 동작 방식

아래 우선순위로 제목을 결정한 뒤 제어문자를 공백으로 치환하고 앞뒤 공백을 정리해 stdout으로 한 줄 출력합니다.

1. `~/.gemini/antigravity-cli/annotations/<conversation_id>.pbtxt`의 `title:` 항목 (일반 따옴표 문자열·이스케이프 문자열·비인용 문자열 지원)
2. stdin JSON의 `.conversation_title`
3. `.workspace.current_dir` 또는 `.cwd`의 폴더명(basename)
4. 위 항목이 모두 비어 있으면 `"Antigravity"` 폴백

제목이 직전 값과 달라졌을 때만 `/dev/tty`로 OSC 1 이스케이프 시퀀스(`\033]1;<제목>\007`)를 전송하고, 성공 시 `agy` 프로세스(`PPID`)별 캐시 파일(`${TMPDIR:-/tmp}/agy-title-${PPID}`)을 갱신합니다.

## 요구사항

- POSIX `sh`
- `/usr/bin/jq` (스크립트가 `/usr/bin/jq`를 직접 호출합니다)

## 설치와 되돌리기

패키지 루트에서 `title`만 설치합니다.

```sh
sh packages/agy-tools/scripts/agy-tools.sh install --only title
```

실행하면 `~/.gemini/antigravity-cli/title.sh`를 복사하고 `~/.gemini/antigravity-cli/settings.json`의 `.title`을 등록합니다. 기존 파일이 있으면 `~/.local/state/hee-tool-settings/agy-tools/backup/<타임스탬프>/`에 백업됩니다.

되돌리려면 백업 디렉터리에서 `settings.json`과 `title.sh`를 복원하거나, `~/.gemini/antigravity-cli/settings.json`에서 `.title` 키를 제거하세요.
