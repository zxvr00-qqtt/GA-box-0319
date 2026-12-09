import assert from "node:assert/strict";
import { linkifyChatText, trimUrlTail } from "../js/chat-links.js";

const A = (href, text = href) => `<a class="chat-link" href="${href}" target="_blank" rel="noopener noreferrer" draggable="false">${text}</a>`;

assert.equal(
  linkifyChatText("https://youtube.com/shorts/8K-NjOPfHY8?si=FHless9koJYkqgOZ\n\n好棒的感覺ㄛㄅ"),
  `${A("https://youtube.com/shorts/8K-NjOPfHY8?si=FHless9koJYkqgOZ")}\n\n好棒的感覺ㄛㄅ`,
  "YouTube URL from the screenshot becomes a link; text after it stays text",
);
assert.equal(linkifyChatText("看 www.google.com！"), `看 ${A("https://www.google.com", "www.google.com")}！`, "www. links get https://");
assert.equal(linkifyChatText("（https://a.com/p）。"), `（${A("https://a.com/p")}）。`, "trailing punctuation stays outside");
assert.equal(linkifyChatText("https://en.wikipedia.org/wiki/A_(b)"), A("https://en.wikipedia.org/wiki/A_(b)"), "balanced brackets stay in the URL");
assert.equal(linkifyChatText("a https://x.io/1, b http://y.io/2、c"), `a ${A("https://x.io/1")}, b ${A("http://y.io/2")}、c`, "several links");
assert.equal(linkifyChatText("<b>x</b> https://x.io/?a=1&b=2"), `&lt;b&gt;x&lt;/b&gt; ${A("https://x.io/?a=1&amp;b=2")}`, "HTML is escaped");
assert.equal(linkifyChatText('https://x.io/"onmouseover="alert(1)'), `${A("https://x.io/")}&quot;onmouseover=&quot;alert(1)`, "quote ends the URL and is escaped");
assert.equal(linkifyChatText("javascript:alert(1) ftp://x.io"), "javascript:alert(1) ftp://x.io", "only http(s)/www become links");
assert.equal(linkifyChatText("https://"), "https://", "bare scheme is not a link");
assert.equal(linkifyChatText("mail me@example.com"), "mail me@example.com", "email is not a link");
assert.equal(linkifyChatText(""), "");
assert.equal(trimUrlTail("https://a.com/x)."), "https://a.com/x");
console.log("chat-links tests ok");
