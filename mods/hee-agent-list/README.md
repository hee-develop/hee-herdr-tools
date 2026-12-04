# hee-agent-list

에이전트 목록 사이드바입니다. 에이전트를 우선순위 또는 space별로 묶어 보여 줍니다.

## 무엇을 하나

- 레이아웃의 사이드바(`sidebar-lists`) 아래쪽 `agents` 블록으로 뜹니다.
- 두 가지 보기: `Priority`(Needs you, Done, Working, Idle 구역 순)와 `Grouped by space`. 헤더의 정렬 버튼이 `Sort agents` 팝업을 열고, 고른 값은 `shared("agents.sort")`에 저장됩니다.
- 헤더는 `Agents`와 전체 에이전트 수를 보여 줍니다. space별 보기에서는 `Needs you` 구역이 없으므로 빨간 `N needs you`/`N need you`도 붙습니다.
- 하위 에이전트(sub-agent)는 트리 선으로 부모 아래에 보여 주고, 하위 중 가장 급한 상태가 부모 자리를 차지합니다. 접기 화살표(툴팁 `Show helpers`/`Hide helpers`)로 접으면 개수와 가장 급한 상태 색을 보여 줍니다. 접기 선택은 `localStorage`의 `helpers.folded`에 에이전트별로 저장되고, 사라진 에이전트의 선택은 정리됩니다. 선택이 없는 에이전트는 레이아웃 옵션 `helpers`(`show` 또는 `folded`)를 따르며, 하위 에이전트가 `blocked`이면 접을 수 없고 항상 펼쳐집니다.
- 구역 헤더를 눌러도 접습니다(세션 동안만 기억). 예외로 Priority 보기의 Idle 구역은 처음에 접혀 있고, 열고 닫은 상태가 `idle.open`에 저장되며 헤더에 화살표가 항상 보입니다.
- 행에 마우스를 올리면 `space · 세부 이름 · 머신` 툴팁이 뜹니다(빈 항목은 생략).
- 상태 표시: Working은 회전 아이콘, Needs you는 배지, Idle은 빈 원, Done은 점입니다. 상태가 바뀐 시각을 기억해 경과 시간(`<1m`, `5m`, `2h`, `3d`)을 보여 줍니다.
- 확인한 Done 에이전트는 자리를 떠날 때까지 Done 구역에 남습니다.
- 사이드바 폭이 160px 미만이면 하위 에이전트를 숨기는 좁은(레일) 보기로 바뀝니다. 레일에서는 프로그램 아이콘(없으면 번호)을 보여 주고, 툴팁은 `space · 탭`입니다. 아래쪽 `»` 버튼은 `sidebar.js`의 `toggleSidebar`로 사이드바를 펼칩니다. 레이아웃별 폭 기억, 레이아웃 옵션 `sidebar_button`(`rail`/`hide`), `sheet-left-margin` 처리는 이 함수가 맡습니다.
- 에이전트를 누르면 그 pane으로 이동하고, pane이 없는 하위 에이전트는 peek으로 엽니다.

## 구조

정렬 메뉴는 같은 mod가 `props.sortMenu: true`로 자기 자신을 팝업으로 열어 그립니다. 순수 로직은 `logic.js`입니다. 사이드바 접기·펼치기는 `sidebar.js`입니다.

## 원본

herdr 내장 `agents` mod(0.1.20)를 복제해 수정한 파생물입니다(Apache License 2.0, 루트의 `NOTICE` 참고). 그룹/우선순위 보기와 하위 에이전트 우선순위 반영이 이 저장소에서 바꾼 부분입니다. `sidebar.js`는 내장 `sheet-side` mod(0.1.20)의 같은 이름 파일을 그대로 복사했습니다(Apache License 2.0). 하위 에이전트 접기 저장, Idle 구역 기억, 툴팁, 헤더 개수도 `sheet-side` 동작을 옮긴 것입니다.

## 의존

- herdr 내장 `workspace-chrome` mod의 아이콘(`mods/workspace-chrome/*.svg`)을 씁니다.
- 레이아웃에서 `sidebar` 블록의 폭을 읽어 좁은 보기를 정합니다.
- 레이아웃 옵션 `helpers`와 `sidebar_button`을 읽습니다.
- 로드 점검(`checking()`) 중에는 타이머를 시작하지 않고 `localStorage`에 쓰지 않습니다.
