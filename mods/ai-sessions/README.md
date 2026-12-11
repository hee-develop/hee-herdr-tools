# ai-sessions

Claude Code, Codex, Antigravity CLI(agy)의 세션을 최근순 목록으로 보여 주고, 눌러서 터미널로 여는 mod입니다. 오른쪽 패널(Files, Changes, Git 옆)의 Sessions 탭으로 뜹니다.

## 무엇을 하나

- 디스크에 남은 세션 기록을 읽어 한 목록에 모읍니다. 최근 30일 안에 수정된 것만, 도구별로 Claude 60개, Codex 40개, agy 40개까지 봅니다.
- 이미 Herdr 터미널에서 실행 중인 세션에는 상태색 점과 `실행 중` 글자가 붙습니다. 색은 같은 터미널의 에이전트 상태(working, blocked, done)를 따르고, 대기(idle)이거나 상태를 모르면 강조색입니다. 입력이 필요한 상태(blocked)는 툴팁에 `입력 필요`로 나옵니다.
- 각 행은 두 줄이고 높이는 48px(위아래 여백 4px씩)입니다. 첫 줄은 도구 아이콘, 제목, 상대 시간(`<1m`, `42m`, `5h`, `3d`) 또는 `실행 중` 표시이고, 둘째 줄은 세션의 space 이름이나 작업 폴더 이름(홈은 `~`)입니다. 툴팁에는 제목, 전체 경로, 클릭 동작이 나옵니다.
- 레이아웃의 `panel-body` stack 안 `sessions` 블록(`props.bare: true`)으로 뜨고, 탭 바의 `Sessions` 버튼(`sessions.svg` 아이콘)으로 여닫습니다. 패널의 최소 폭이 280px이라 거의 쓰이지 않지만, 블록 폭이 120px보다 좁으면 도구 아이콘만 세로로 보여 주고 실행 중인 세션은 아이콘 옆에 작은 점이 붙습니다. 사이드바 같은 곳에 직접 배치해도 동작합니다.

## 조작

- 실행 중인 세션을 클릭하면 새로 열지 않고 그 터미널로 이동합니다(다른 space나 탭이어도). pane이 없는 터미널(하위 에이전트)은 `terminal.peek`으로 엽니다.
- 저장된 세션을 클릭하면 새 탭에서 이어서 엽니다.
  - 열 위치: 세션 작업 폴더(cwd)를 `folder`로 가진 로컬 space, 없으면 그 폴더에서 열려 있는 pane의 탭이 속한 space입니다. 후보가 여럿이면 지금 보는 space를 먼저, 그다음 첫 번째를 씁니다. 맞는 space가 없으면 지금 보는 space에 새 탭을 엽니다. space가 하나도 없으면 새 space를 만듭니다.
  - 폴더가 없어졌으면 `세션 폴더가 없습니다` 알림을 띄우고 열지 않습니다.
  - 작업 폴더를 알 수 없는 세션(agy 일부)은 폴더 지정 없이 열립니다.
  - 같은 세션을 연달아 눌러 탭이 두 개 생기지 않도록, 연 직후 4초 동안은 `여는 중…`으로 표시하고 클릭을 무시합니다.
- 머리줄(높이 32px)의 오른쪽에는 마지막 업데이트 시각(`HH:MM`, 저장 세션 스캔이 마지막으로 끝난 시각이고 툴팁에 초까지 나옵니다. 한 번도 끝나지 않았으면 안 보임), 필터 드롭다운 버튼, 새로고침 버튼이 있습니다.
- 필터 버튼(필터 아이콘, 켜진 필터가 있으면 개수와 강조 배경)을 누르면 팝업 메뉴가 열립니다. 항목을 눌러도 메뉴는 열린 채로 켜고 끌 수 있고(체크 표시), 여러 개를 함께 켜면 모두 만족하는 세션만 보입니다(AND). 다만 서비스 그룹은 켠 것 중 하나에 해당하면 되고(OR), 그 결과에 나머지 필터가 AND로 걸립니다. 서비스, 상태(`실행 중`·`실행 중이 아님`), 그 밖의 필터가 각각 한 그룹이라 그룹 사이와 `필터 모두 끄기` 위에 구분선이 있습니다. Esc로 닫습니다.
  - `Claude`, `Codex`, `agy`: 라벨 앞에 도구 아이콘이 붙은 서비스 그룹입니다. 여러 개를 켜면 그중 하나인 세션이 보이고, 하나도 켜지 않으면 모든 서비스가 보입니다. 다른 필터와는 AND입니다.
  - `실행 중`: 열려 있는 터미널이 있는 세션. `실행 중이 아님`: 없는 세션. 둘은 서로 배타라 하나를 켜면 다른 하나가 꺼집니다.
  - `오늘 사용함`: 수정 시각이 오늘 로컬 0시 이후인 세션.
  - `현재 space 폴더`: 행의 space(실행 중이면 터미널이 속한 space, 아니면 세션 폴더와 맞는 space)가 지금 보는 space인 세션.
  - `필터 모두 끄기`: 켜진 필터가 있을 때만 눌립니다. 조건에 맞는 세션이 없으면 `조건에 맞는 세션이 없습니다.`가 나옵니다.
- 새로고침 버튼은 저장 세션을 바로 다시 읽습니다(읽는 동안 아이콘이 돕니다).

## 구조

- `logic.js`는 herdr·gpui에 의존하지 않는 순수 로직입니다. 스캔용 셸 스크립트(`sh -c SCRIPT ai-sessions <인자...>`, `$1`은 `home()`), 출력 파서, 터미널 연결, space 선택, 포맷터가 들어 있고 `tests/ai-sessions.test.js`가 임시 HOME에 가짜 기록을 만들어 스크립트까지 실제로 돌려 검증합니다.
- 패널 탭은 숨겨져도(패널을 닫거나 다른 탭이 선택돼도) mod와 타이머가 계속 살아 있으므로, `isModShown(layout(), "ai-sessions")`로 이 블록이 실제로 보이는지 확인해 보이지 않을 때는 스캔을 쉽니다(창이 보이지 않을 때도 쉼). 보이지 않다가 보이게 되면 실행 중 스캔을 바로 한 번 돌리고, 마지막 저장 스캔이 60초보다 오래됐으면 저장 스캔도 돕니다.
- 필터 상태는 `shared("ai-sessions.filters")`에 영문 키 문자열 배열(`claude`, `codex`, `agy`, `running`, `notRunning`, `today`, `currentSpace`)로 저장됩니다. 필터 메뉴는 mod가 자기 자신을 `props { menu: true }`인 팝업으로 열어 그리는 인스턴스(`menu.js`)이고 스캔이나 타이머를 돌리지 않습니다. 메뉴가 `setShared`로 바꾸면 목록 인스턴스가 render에서 shared를 읽어 적용하며, 모르는 값은 무시합니다. 조건 계산은 `logic.js`의 `applyFilters`, `toggleFilter`입니다.
- 저장 세션 스캔은 보일 때 60초마다, 새로고침 버튼과 세션을 연 직후에 돕니다.
  - Claude Code: `~/.claude/projects/<인코딩된 경로>/<세션 id>.jsonl`. 2단계로 읽습니다. 먼저 `find`와 `stat`으로 최근 30일 파일의 수정 시각과 경로만 받아 최신 60개를 고르고, 캐시와 수정 시각이 다른 파일만 `grep`으로 파싱합니다(cwd, entrypoint, 제목). 지금 실행 중인 세션의 파일은 60개 한도와 상관없이 항상 넣습니다. 헤드리스(`claude -p`, entrypoint `sdk-cli`) 세션은 빼고, 캐시로 헤드리스임을 아는 파일은 한도 칸을 차지하지 않게 건너뛰어 다음 파일로 채웁니다(한 번에 최대 3라운드). 캐시가 빈 첫 스캔은 수 초가 걸리고, 그 뒤로는 바뀐 파일만 읽습니다. 제목은 customTitle(마지막) > aiTitle(마지막) > 첫 사용자 프롬프트 > `(제목 없음)` 순입니다. 디렉터리 이름이 `-`로 시작하므로 항상 절대경로로 다룹니다.
  - Codex: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`의 첫 줄(`session_meta`)에서 `thread_source`가 `user`이고 `source`가 `exec`가 아닌 것만 씁니다. 제목은 `~/.codex/session_index.jsonl`(마지막 3000줄, 같은 id는 마지막 줄)의 `thread_name`, 없으면 첫 사용자 입력(`#`·`<`로 시작하지 않는 것)입니다.
  - agy: `~/.gemini/antigravity-cli/conversation_summaries.db`를 `sqlite3`로 읽습니다(중첩·종료된 대화 제외). 제목이 비면 preview를 씁니다. DB가 WAL 모드이고 `-shm` 파일이 없으면 `-readonly`로 열리지 않아서, 그때는 임시 폴더로 복사해 읽습니다. DB가 없으면 빈 목록입니다.
- 실행 중 스캔은 보일 때 5초마다, `sh` 한 번의 exec로 끝냅니다. `ps`로 부모 표를 만들고, Claude는 `~/.claude/sessions/<pid>.json`(살아 있는 pid만), Codex는 `lsof`로 열린 `rollout-...-<uuid>.jsonl`, agy는 `lsof`로 열린 `antigravity-cli/presence/<uuid>.lock`에서 (도구, pid, 세션 id)를 얻습니다. 각 pid에서 부모로 최대 32단계 올라가며 Herdr 터미널의 셸 pid나 foreground pid와 만나면 그 터미널에 연결합니다. 화면 밖(`herdr.space`·`herdr.tab` 라벨이 없는) 터미널과 원격 터미널은 제외합니다.
- 저장 기록이 없는데 실행 중인 세션(아주 오래된 세션을 재개한 경우 등)은 터미널 제목과 폴더로 최소 행을 만들어 목록에 넣습니다. 시각은 터미널의 상태 변경 시각, 없으면 터미널을 만든 시각을 씁니다. 실행 중 스캔에서 목록에 없는 Claude 세션을 처음 보면 저장 세션 스캔을 한 번 더 돌립니다.
- render는 스캔 결과로 만든 목록과 live 데이터(`spaces`, `panes`, `agents`, `terminals`)만 조합하고 무거운 계산을 하지 않습니다.

## 원본

herdr 내장 mod의 복제본이 아니라 이 저장소에서 새로 작성한 mod입니다. 행·머리줄 모양은 내장 `sheet-side`(heading, agents 목록)를 따르되 오른쪽 패널의 다른 mod와 맞게 머리줄 높이를 32px로 했고, 도구 아이콘은 앱 홈의 `icons/claude.svg`, `codex.svg`, `antigravity.svg`를 씁니다.

## 의존

- macOS의 `/bin/sh`, `ps`, `find`, `stat`, `grep`, `sed`, `/usr/sbin/lsof`, `/usr/bin/sqlite3`.
- 탭 바 버튼은 `hee-tab-bar` mod가 그립니다(`Sessions` 아이콘은 이 mod의 `sessions.svg`).
- 앱 홈의 도구 아이콘(`icons/claude.svg`, `icons/codex.svg`, `icons/antigravity.svg`).
- 세션을 여는 `claude`, `codex`, `agy` 명령(사용자 셸의 PATH).
