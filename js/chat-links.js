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

/** v51: shorten a long URL for the link menu, keeping the start and the end. */
export function shortenUrl(href, max = 64) {
  const s = String(href || "");
  if (s.length <= max) return s;
  const head = Math.ceil((max - 1) * 0.65);
  const tail = max - 1 - head;
  return `${s.slice(0, head)}…${s.slice(s.length - tail)}`;
}

/** Only http(s) links may be opened from the menu. */
export function safeLinkHref(href) {
  try {
    const u = new URL(String(href || ""), "https://example.invalid/");
    return u.protocol === "https:" || u.protocol === "http:" ? String(href) : "";
  } catch {
    return "";
  }
}

/**
 * v51: tapping a chat link opens a small menu (直接開啟 / 複製網址 / 取消) instead of leaving the app.
 * deps: { modalRoot, closeModal, toast, copyText, openWindow }
 */
export function openLinkMenu(href, { modalRoot, closeModal, toast, copyText, openWindow = (u) => window.open(u, "_blank", "noopener,noreferrer"), escape = escapeHtml } = {}) {
  const url = safeLinkHref(href);
  if (!url || !modalRoot) return false;
  modalRoot.innerHTML = `
    <div class="backdrop" data-link-close></div>
    <div class="sheet link-sheet" role="dialog" aria-modal="true" aria-labelledby="link-title" data-link-sheet>
      <div class="sheet-handle"></div>
      <h2 id="link-title">開啟連結</h2>
      <p class="link-url" data-link-url>${escape(shortenUrl(url))}</p>
      <div class="stack">
        <button type="button" class="btn btn-primary btn-block" data-link-open>直接開啟</button>
        <button type="button" class="btn btn-ghost btn-block" data-link-copy>複製網址</button>
        <button type="button" class="btn btn-ghost btn-block" data-link-close>取消</button>
      </div>
    </div>`;
  modalRoot.querySelectorAll("[data-link-close]").forEach((el) => el.addEventListener("click", () => closeModal?.()));
  modalRoot.querySelector("[data-link-open]").addEventListener("click", () => {
    closeModal?.();
    openWindow(url);
  });
  modalRoot.querySelector("[data-link-copy]").addEventListener("click", async () => {
    closeModal?.();
    if (copyText) await copyText(url, "已複製網址");
    else toast?.("已複製網址");
  });
  return true;
}

/** Delegated click handler for chat links. Returns true when it handled the click. */
export function handleChatLinkClick(event, deps) {
  const a = event.target?.closest?.("a.chat-link");
  if (!a) return false;
  event.preventDefault();
  openLinkMenu(a.getAttribute("href"), deps);
  return true;
}
