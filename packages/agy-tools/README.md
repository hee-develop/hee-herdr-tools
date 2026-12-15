# agy-tools

Antigravity CLI(`agy`)용 커스텀 상태줄(`statusline`)과 실시간 터미널 탭 제목(`title`) 스크립트 모음입니다.

## 구성

| 이름 | 하는 일 | 문서 |
| --- | --- | --- |
| `statusline` | 프로젝트명, 컨텍스트 사용량, 5시간 쿼터, Git 브랜치, 세션 ID, 선택적 heka 건강 경보를 배지로 표시 | [statusline/README.md](statusline/README.md) |
| `title` | `annotations/<conversation_id>.pbtxt` 기반 실시간 대화 제목을 OSC 1 탭 제목과 stdout으로 출력 | [title/README.md](title/README.md) |

## 설치·상태 확인·역복사

### 패키지 직접 실행

```sh
# 상태 확인 (차이 있으면 종료코드 1)
sh packages/agy-tools/scripts/agy-tools.sh status

# 전체 설치 (~/.gemini/antigravity-cli/ 복사 및 settings.json 자동 등록)
sh packages/agy-tools/scripts/agy-tools.sh install

# 일부 항목만 설치 / 미리보기 / settings.json 등록 생략
sh packages/agy-tools/scripts/agy-tools.sh install --only statusline
sh packages/agy-tools/scripts/agy-tools.sh install --dry-run
sh packages/agy-tools/scripts/agy-tools.sh install --no-register-settings

# 홈에 수정된 설치본을 저장소로 역복사
sh packages/agy-tools/scripts/agy-tools.sh capture
sh packages/agy-tools/scripts/agy-tools.sh capture --dry-run
sh packages/agy-tools/scripts/agy-tools.sh capture --force
```

### 루트 통합 명령

```sh
sh scripts/hee-tool-settings.sh status --package agy-tools
sh scripts/hee-tool-settings.sh install --package agy-tools
sh scripts/hee-tool-settings.sh capture --package agy-tools
```

대상 루트는 `HEE_AGY_TOOLS_HOME` 또는 `HEE_TOOL_SETTINGS_HOME`(기본 `$HOME`)으로 바꿀 수 있습니다.

## `settings.json` 자동 등록과 백업

- `install`은 `~/.gemini/antigravity-cli/settings.json`에 `.statusLine`과 `.title`을 자동으로 등록합니다(`--no-register-settings`로 생략 가능).
- 기존 `statusline.sh`, `title.sh`, `settings.json`을 덮어쓸 때는 `~/.local/state/hee-tool-settings/agy-tools/backup/<타임스탬프>/`에 원본을 백업합니다.
- 이미 기대한 설정이 등록돼 있으면 `settings.json`을 다시 쓰지 않고 백업도 만들지 않습니다. 다른 최상위 키는 그대로 보존합니다.
- 설정 등록만 따로 확인하거나 적용하려면 `register-settings.sh`를 직접 실행합니다:

```sh
sh packages/agy-tools/scripts/register-settings.sh --check
sh packages/agy-tools/scripts/register-settings.sh --dry-run
sh packages/agy-tools/scripts/register-settings.sh --only statusline,title
```

라이선스와 서드파티 출처는 [LICENSE](../../LICENSE) 및 [NOTICE](../../NOTICE)를 참고하세요.
