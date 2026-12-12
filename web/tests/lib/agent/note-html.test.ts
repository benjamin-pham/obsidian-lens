import { describe, expect, it } from "vitest";
import { filterChatHtml } from "@/lib/agent/note-html";

const V = "demo vault";
const ASSET = "/api/v/demo%20vault/assets/";
const f = (html: string) => filterChatHtml(html, V);

describe("filterChatHtml", () => {
  it("replaces a remote img with an external link labelled by its alt", () => {
    const out = f('<p><img src="https://evil.test/x.png?q=1" alt="pic"></p>');
    expect(out).not.toContain("<img");
    expect(out).toContain(
      '<a href="https://evil.test/x.png?q=1" target="_blank" rel="noopener noreferrer">pic</a>',
    );
  });

  it("keeps an img served from this vault's assets", () => {
    const out = f(`<img src="${ASSET}a.png" alt="a">`);
    expect(out).toContain(`<img src="${ASSET}a.png" alt="a">`);
  });

  it("does not keep an asset of another vault", () => {
    expect(f('<img src="/api/v/other/assets/a.png">')).not.toContain("<img");
  });

  it.each([
    ["iframe", '<iframe src="https://x.test/e"></iframe>', "https://x.test/e"],
    ["video", '<video src="https://x.test/v.mp4"></video>', "https://x.test/v.mp4"],
    ["audio", '<audio src="https://x.test/a.mp3"></audio>', "https://x.test/a.mp3"],
    ["video", '<video><source src="https://x.test/s.mp4"></video>', "https://x.test/s.mp4"],
  ])("replaces a remote %s with a link", (tag, html, url) => {
    const out = f(html);
    expect(out).not.toContain(`<${tag}`);
    expect(out).not.toContain("<source");
    expect(out).toContain(`<a href="${url}"`);
  });

  it("drops non-http remote sources entirely", () => {
    const out = f('<img src="data:image/png;base64,AAAA"><iframe src="javascript:alert(1)"></iframe>');
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("<a");
  });

  it("strips poster, srcset and url() styles but keeps plain styles", () => {
    const video = f(`<video src="${ASSET}v.mp4" poster="https://x.test/p.png"></video>`);
    expect(video).toContain("<video");
    expect(video).not.toContain("poster");
    const img = f(`<img src="${ASSET}a.png" srcset="https://x.test/b.png 2x">`);
    expect(img).toContain("<img");
    expect(img).not.toContain("srcset");
    expect(f('<div style="background:url(https://x.test/z)">t</div>')).toBe("<div>t</div>");
    expect(f('<div style="color:red">t</div>')).toBe('<div style="color:red">t</div>');
  });

  it("opens external links in a new tab but leaves note links alone", () => {
    expect(f('<a href="https://example.com">e</a>')).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">e</a>',
    );
    expect(f('<a href="/v/demo%20vault/notes/A">A</a>')).toBe('<a href="/v/demo%20vault/notes/A">A</a>');
  });

  it.each([
    "background:image-set('https://x/a.png' 1x)",
    "background:\\75 rl(https://x)",
    "background:u/**/rl(https://x)",
    "background:u/*;*/rl(https://x)",
    "color:red;/*",
    "background:src('x')",
  ])("drops the whole style for %s", (style) => {
    const out = f(`<p style="${style}">t</p>`);
    expect(out).not.toContain("style=");
  });

  it("keeps harmless declarations and drops only the unsafe one", () => {
    const out = f('<p style="color:red;background:url(x)">t</p>');
    expect(out).toContain("color:red");
    expect(out).not.toContain("url");
  });
});
