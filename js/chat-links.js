/**
 * v46: turn URLs inside chat text into tappable links (text only, no preview card).
 * Every piece of text is HTML-escaped; only http(s) links are produced.
 */
import { escapeHtml } from "./games.js";

// http://, https:// or www. followed by non-space, non-CJK characters.
const URL_RE = /(^|[^\w@.-])((?:https?:\/\/|www\.)[^\s<>"'`\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+)/gi;
const TRAILING = /[.,;:!?'"、。，．；：！？…‥)\]}>）］｝〉》」』】〕〗〙〛]+$/;

/** Cut trailing punctuation off a URL; keep a closing bracket that closes one inside the URL. */
const CLOSERS = { ")": "(", "]": "[", "}": "{", "）": "（", "］": "［", "｝": "｛" };

export function trimUrlTail(url) {
  let out = url;
  for (;;) {
    const m = TRAILING.exec(out);
    if (!m) return out;
    const tail = m[0];
    // Walk the trailing punctuation from the end; a closing bracket stays only if it
    // closes a bracket inside the URL, e.g. https://en.wikipedia.org/wiki/A_(b)
    let cut = out.length;
    for (let i = tail.length - 1; i >= 0; i -= 1) {
      const ch = tail[i];
      const open = CLOSERS[ch];
      const body = out.slice(0, cut - 1);
      if (open) {
        const opens = body.split(open).length - 1;
        const closes = body.split(ch).length - 1;
        if (opens > closes) break;
      }
      cut -= 1;
    }
    if (cut === out.length) return out;
    out = out.slice(0, cut);
  }
}

/** Message text -> safe HTML where URLs are <a target="_blank" rel="noopener noreferrer">. */
export function linkifyChatText(text) {
  const src = String(text ?? "");
  let out = "";
  let last = 0;
  URL_RE.lastIndex = 0;
  let m;
  while ((m = URL_RE.exec(src))) {
    const start = m.index + m[1].length;
    const raw = m[2];
    const url = trimUrlTail(raw);
    // Need something after the scheme / www.
    if (!/^(?:https?:\/\/|www\.)[^\s/]+\S*$/i.test(url) || /^(?:https?:\/\/|www\.)$/i.test(url)) {
      continue;
    }
    out += escapeHtml(src.slice(last, start));
    const href = /^www\./i.test(url) ? `https://${url}` : url;
    out += `<a class="chat-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" draggable="false">${escapeHtml(url)}</a>`;
    last = start + url.length;
    URL_RE.lastIndex = last;
  }
  out += escapeHtml(src.slice(last));
  return out;
}
