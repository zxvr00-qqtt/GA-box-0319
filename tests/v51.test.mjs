// v51: icon cache matching, push text, and the chat link menu.
import { readFileSync } from "node:fs";
import { handleChatLinkClick, openLinkMenu, safeLinkHref, shortenUrl } from "../js/chat-links.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");

/* ---- icons: run the service worker fetch handler with fake caches ---- */
function runSw() {
  const listeners = {};
  const store = new Map();
  const keyOf = (r) => (typeof r === "string" ? new URL(r, "https://x.test/app/sw.js").href : r.url);
  const cache = {
    match: async (r, opts) => {
      const want = new URL(keyOf(r));
      for (const [k, v] of store) {
        const have = new URL(k);
        if (have.pathname === want.pathname && (opts?.ignoreSearch || have.search === want.search)) return v;
      }
      return undefined;
    },
    put: async (r, v) => void store.set(keyOf(r), v),
    addAll: async (list) => list.forEach((p) => store.set(keyOf(p), { body: p, ok: true })),
  };
  const self = {
    location: { href: "https://x.test/app/sw.js", origin: "https://x.test" },
    addEventListener: (t, fn) => (listeners[t] = fn),
    skipWaiting: () => {},
    clients: { claim: () => {} },
    registration: {},
  };
  const caches = { open: async () => cache, keys: async () => [], delete: async () => true, match: (r, o) => cache.match(r, o) };
  const fetched = [];
  const fetch = async (r) => {
    fetched.push(keyOf(r));
    return { ok: true, type: "basic", body: "network", clone() { return this; } };
  };
  new Function("self", "caches", "fetch", sw)(self, caches, fetch);
  return { listeners, cache, fetched };
}
{
  const { listeners, cache, fetched } = runSw();
  let installed;
  listeners.install({ waitUntil: (p) => (installed = p) });
  await installed;
  for (const icon of ["apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-512-maskable.png"]) {
    for (const q of ["", "?v=51", "?v=50"]) {
      let responded;
      listeners.fetch({ request: { method: "GET", url: `https://x.test/app/icons/${icon}${q}`, mode: "no-cors" }, respondWith: (p) => (responded = p) });
      const res = await responded;
      assert(res && res.body === `./icons/${icon}`, `${icon}${q} served from cache, got ${res && res.body}`);
    }
  }
  assert(fetched.length === 0, "no icon went to the network");
  // non-icon assets still match exactly (query matters)
  let responded;
  listeners.fetch({ request: { method: "GET", url: "https://x.test/app/js/app.js?x=1", mode: "no-cors" }, respondWith: (p) => (responded = p) });
  await responded;
  assert(fetched.length === 1, "non-icon query still goes to network");
  void cache;
}
assert(sw.includes('ignoreSearch: true'), "sw uses ignoreSearch for icons");

/* ---- push text ---- */
assert(sw.includes('showNotification("遊戲", {') && sw.includes('body: "活動簽到已刷新"'), "push shows 遊戲 / 活動簽到已刷新");
assert(!sw.includes("你有新訊息") && !sw.includes('showNotification("遊戲廳"'), "old push text gone");
const pushBlock = sw.slice(sw.indexOf('addEventListener("push"'), sw.indexOf('addEventListener("notificationclick"'));
assert(!/event\.data/.test(pushBlock), "push shows no payload content");

/* ---- link menu ---- */
assert(shortenUrl("https://a.b/c") === "https://a.b/c", "short url unchanged");
const long = "https://example.com/" + "x".repeat(200);
const sh = shortenUrl(long);
assert(sh.length === 64 && sh.includes("…") && sh.startsWith("https://example.com/") && sh.endsWith("xxx"), "long url shortened");
assert(safeLinkHref("https://example.com") === "https://example.com" && safeLinkHref("javascript:alert(1)") === "" && safeLinkHref("data:text/html,x") === "", "only http(s)");

function fakeEl() {
  const el = { handlers: {}, children: {}, innerHTML: "", addEventListener(t, fn) { (this.handlers[t] ||= []).push(fn); }, click() { (this.handlers.click || []).forEach((f) => f()); } };
  return el;
}
function fakeRoot() {
  const root = fakeEl();
  root.nodes = {};
  root.querySelectorAll = (sel) => root.nodes[sel] || [];
  root.querySelector = (sel) => (root.nodes[sel] || [])[0] || null;
  return root;
}
{
  const root = fakeRoot();
  const close = fakeEl(), open = fakeEl(), copy = fakeEl(), backdrop = fakeEl();
  root.nodes = { "[data-link-close]": [backdrop, close], "[data-link-open]": [open], "[data-link-copy]": [copy] };
  let closed = 0, opened = null, copied = null;
  const deps = { modalRoot: root, closeModal: () => closed++, copyText: async (t, m) => (copied = [t, m]), openWindow: (u) => (opened = u) };
  let prevented = 0;
  const link = { getAttribute: () => "https://example.com/page" };
  const handled = handleChatLinkClick({ target: { closest: (sel) => (sel === "a.chat-link" ? link : null) }, preventDefault: () => prevented++ }, deps);
  assert(handled && prevented === 1, "link click intercepted");
  assert(root.innerHTML.includes("直接開啟") && root.innerHTML.includes("複製網址") && root.innerHTML.includes("取消") && root.innerHTML.includes("https://example.com/page"), "menu shows url and three actions");
  open.click();
  assert(opened === "https://example.com/page" && closed === 1, "直接開啟 opens in new window");
  await copy.handlers.click[0]();
  assert(copied && copied[0] === "https://example.com/page" && copied[1] === "已複製網址" && closed === 2, "複製網址 copies and toasts");
  backdrop.click();
  assert(closed === 3 && opened === "https://example.com/page", "backdrop closes without opening");
  assert(!handleChatLinkClick({ target: { closest: () => null }, preventDefault: () => prevented++ }, deps) && prevented === 1, "other clicks untouched");
  assert(!openLinkMenu("javascript:alert(1)", deps), "unsafe link refused");
}
console.log("v51.test.mjs ok");
