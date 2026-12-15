# herdr-resume

재부팅이나 herdr-core 손실로 잃은 터미널을 herdr가 되살릴 때, 그 안에서 실행 중이던 에이전트(Claude Code, Codex, Antigravity CLI)를 같은 세션·같은 실행 플래그로 다시 띄우는 스크립트입니다.

## 무엇을 하나

herdr-core는 잃어버린 kept 터미널을 되살릴 때, 그 안의 프로그램이 OSC 7577(Program Resume Protocol)로 등록해 둔 명령을 다시 실행합니다. 등록이 없으면 셸만 뜹니다. 에이전트의 SessionStart 훅이 `herdr-resume.sh hook`을 실행해 `herdr-resume.sh launch <에이전트> <세션 ID> <실행 파일> <유지할 플래그...>`를 등록해 두고, 복원할 때 이 `launch`가 세션 기록이 있으면 재개 형태로, 없으면 새 실행 형태로 에이전트를 실행합니다.

### 지원 에이전트

- Claude Code: SessionStart 훅(`hook`)으로 등록합니다.
- Codex: SessionStart 훅(`hook codex`)으로 등록합니다. 공유 app-server 데몬에서 훅이 실행되면 어느 탭인지 알 수 없으므로 등록하지 않습니다.
- Antigravity CLI(`agy`): SessionStart(새 대화·`/clear`)와 PreInvocation(`--conversation`으로 재개하면 SessionStart가 오지 않음) 훅(`hook agy`)으로 등록합니다. PreInvocation은 모델 호출마다 오므로, 같은 프로세스·같은 대화로 이미 등록했으면 다시 등록하지 않습니다.
- Copilot CLI: 스스로 복원 명령을 등록하므로 훅이 필요 없습니다.

### 플래그 복원 규칙

- 권한 우회 플래그(`--dangerously-skip-permissions`, `--yolo` 등)를 포함해 실행 플래그를 원래 순서대로 그대로 복원합니다.
- 세션을 고르거나 이어가는 플래그(`--resume`, `--continue`, 세션 ID 등)와 초기 프롬프트는 제거합니다. 재개할 때 프롬프트가 다시 전송되지 않게 하기 위해서입니다.
- 비대화형 실행(`claude -p`, `codex exec`, `agy -p` 등)은 등록하지 않습니다.

## 설치

일괄 설치 `sh packages/herdr-tools/scripts/hee-herdr-tools.sh install`이 다음을 합니다. 이 항목만 설치하려면 `--only herdr-resume`을 씁니다.

- `extensions/herdr-resume/herdr-resume.sh`를 `~/.claude/scripts/herdr-resume.sh`로 복사합니다(실행 권한 755). 이미 등록된 복원 명령이 이 절대경로를 가리키므로 설치 경로를 바꾸지 않습니다.
- `extensions/herdr-resume/register-hooks.sh`로 각 에이전트 설정에 훅을 등록합니다. 설정 폴더(`~/.claude`, `~/.codex`, `~/.gemini`)가 있는 에이전트만 처리하고, 이미 등록돼 있으면 파일을 다시 쓰지 않습니다. 다른 훅과 설정은 그대로 둡니다.
  - Claude Code: `~/.claude/settings.json`의 `hooks.SessionStart`
  - Codex: `~/.codex/hooks.json`의 `hooks.SessionStart`
  - Antigravity CLI: `~/.gemini/config/hooks.json`의 `herdr-resume` 키(`SessionStart`, `PreInvocation`)
- 훅 등록에는 `jq`가 필요합니다. 없으면 경고만 하고 스크립트 복사까지만 합니다.
- 훅 등록을 하지 않으려면 `--no-register-hooks`를 붙입니다.
- 덮어쓰거나 고치기 전의 파일은 `~/.local/state/hee-herdr-tools/backup/<타임스탬프>/`에 백업합니다(훅 설정은 `hooks/<에이전트>/` 아래).

```sh
sh packages/herdr-tools/scripts/hee-herdr-tools.sh install --only herdr-resume                       # 스크립트 복사 + 훅 등록
sh packages/herdr-tools/scripts/hee-herdr-tools.sh install --only herdr-resume --no-register-hooks   # 스크립트만 복사
sh packages/herdr-tools/extensions/herdr-resume/register-hooks.sh --check     # 모두 등록돼 있으면 0, 필요하면 1, 오류면 2
sh packages/herdr-tools/extensions/herdr-resume/register-hooks.sh --dry-run   # 바뀔 diff만 출력 (파일은 그대로)
```

Codex는 훅 내용의 해시로 신뢰 상태를 관리하므로, 새 훅을 처음 실행할 때 승인을 물을 수 있습니다.

## 한계

- 에이전트가 SIGKILL로 끝나면 복원 명령이 지워집니다. 이 경우 셸만 복원됩니다.
- agy는 첫 메시지를 보낼 때 대화가 만들어지면서 등록됩니다. 메시지를 보내지 않은 agy는 등록이 없어 셸로 복원됩니다.
- Claude Code·Codex는 시작할 때 등록하므로, 메시지 없이 끝난 세션은 세션 기록이 없어 같은 플래그로 새로 실행합니다.
- 위치 인자(프롬프트)와 옵션 값을 구분하는 "값을 받는 옵션" 표는 각 CLI 버전 기준으로 작성돼 있습니다. 새 버전에서 값 옵션이 늘면 그 값이 프롬프트로 오인되어 버려질 수 있습니다.

## 확인과 디버그

등록된 복원 명령은 herdr-core의 상태 파일에서 확인합니다.

```sh
jq '.terminals[].resume.words[].record.argv' ~/.local/state/herdr-core/default/terminals.json
```

`HERDR_RESUME_DRY_RUN=1`이면 `hook`·`report`는 등록할 내용을 stderr로 출력하고(토큰 제외), `launch`는 실행하지 않고 실행할 argv를 한 줄에 하나씩 stderr로 출력합니다. `plan` 명령은 에이전트 argv로 등록될 내용만 출력합니다.

```sh
sh packages/herdr-tools/extensions/herdr-resume/herdr-resume.sh plan claude s1 -- claude --model opus -r x "프롬프트"
```

## 요구 사항

- macOS와 herdr-core.
- 훅 등록과 훅 실행에 `jq`가 필요합니다.

## 되돌리기

`~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.gemini/config/hooks.json`에서 `herdr-resume.sh hook`을 가리키는 항목을 지우거나 백업으로 복원하고, `~/.claude/scripts/herdr-resume.sh`를 지웁니다.
