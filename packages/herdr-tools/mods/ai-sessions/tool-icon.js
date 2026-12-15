// 도구 아이콘 타일: 세션 목록(main.js)과 필터 메뉴(menu.js)가 함께 쓴다.

import { image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { TOOLS } from "./logic.js";

// 도구 아이콘 타일 색(Claude 프로그램 표의 tile 색). 밝은 테마에서 흰 아이콘이 묻히지 않게 깐다.
const TILE = "#1c1d21";

const TOOL_BY_KEY = new Map(TOOLS.map((t) => [t.key, t]));

export function toolIcon(tool, size) {
  const def = TOOL_BY_KEY.get(tool);
  const tile = h_flex().size(size).flex_none().items_center().justify_center().rounded(4).bg(TILE);
  if (!def) return tile;
  // codex.svg는 흰 둥근 사각형이 이미 그려져 있어 타일을 가득 채우고, 나머지는 타일 안에 조금 작게 올린다.
  const inner = tool === "codex" ? size : Math.round(size * 0.72);
  return tile.child(image(def.icon).size(inner).flex_none());
}
