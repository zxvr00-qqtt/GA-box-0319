/**
 * App / service-worker cache version. Must match the CACHE name in sw.js
 * (`task-game-box-` + APP_VERSION).
 */
export const APP_VERSION = "v47";

export function versionLabel(version = APP_VERSION) {
  return `版本 ${version}`;
}
