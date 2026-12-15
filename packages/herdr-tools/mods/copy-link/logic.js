export const COPY_ORIGIN = "https://copy.invalid";
export const COPY_SCRIPT = 'printf "%s" "$1" | LC_CTYPE=UTF-8 /usr/bin/pbcopy';

const PREFIX = `${COPY_ORIGIN}/`;
const ROUTES = [
  { prefix: "session/", kind: "session", title: "세션 ID 복사됨" },
  { prefix: "text/", kind: "text", title: "클립보드에 복사됨" },
];

/**
 * copy.invalid URL을 파싱해 복사 대상과 알림 제목을 반환한다.
 * @param {unknown} rawUrl
 * @returns {{ kind: "session" | "text", text: string, title: string } | null}
 */
export function parseCopyUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.startsWith(PREFIX)) return null;

  const rest = rawUrl.slice(PREFIX.length).split(/[?#]/, 1)[0];
  const route = ROUTES.find((r) => rest.startsWith(r.prefix));
  if (!route) return null;

  const encoded = rest.slice(route.prefix.length);
  if (!encoded) return null;

  let text;
  try {
    text = decodeURIComponent(encoded);
  } catch {
    return null;
  }

  if (!text || text.includes("\0")) return null;
  return { kind: route.kind, text, title: route.title };
}

/**
 * 텍스트를 macOS 클립보드로 복사하는 셸 명령과 인자 배열을 만든다.
 * @param {string} text
 * @returns {[string, string[]]}
 */
export function copyCommand(text) {
  return ["/bin/sh", ["-c", COPY_SCRIPT, "copy-link", text]];
}

/**
 * Herdr 터미널 링크 클릭 이벤트를 처리해 copy.invalid URL을 클립보드에 복사한다.
 * @param {any} click
 * @param {{ exec: Function, notify: Function }} deps
 * @returns {Promise<"handled" | "pass">}
 */
export async function runCopyLink(click, { exec, notify }) {
  if (click?.link?.kind !== "url") return "pass";

  const parsed = parseCopyUrl(click.link.url || click.link.raw);
  if (!parsed) return "pass";

  const [cmd, args] = copyCommand(parsed.text);
  let r = null;
  try {
    r = await exec(cmd, args, { timeout: 3000 });
  } catch {
    r = null;
  }

  if (r && r.code === 0) {
    notify({
      title: parsed.title,
      body: parsed.text,
      level: "success",
      timeout: 2000,
    });
    return "handled";
  }

  notify({
    title: "클립보드 복사 실패",
    body: (r?.stderr && r.stderr.trim()) || "pbcopy 실행에 실패했습니다",
    level: "error",
  });
  return "handled";
}
