import { exec, notify } from "herdr";
import { runCopyLink } from "./logic.js";

export function handleLink(click) {
  return runCopyLink(click, { exec, notify });
}
