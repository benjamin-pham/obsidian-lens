// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { filterChatSvg } from "@/lib/agent/chat-svg";

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';

describe("filterChatSvg", () => {
  it("removes remote resources but keeps local fragment refs", () => {
    const svg =
      `<svg ${NS}><foreignObject><img src="https://x/a.png"/></foreignObject>` +
      `<image href="https://x/b.png"/><a href="https://x/c"><text>t</text></a>` +
      `<a xlink:href="https://x/d"><text>u</text></a>` +
      `<use href="#ok"/><rect style="fill:url(https://x/e)"/><script>alert(1)</script></svg>`;
    const out = filterChatSvg(svg);
    expect(out).not.toContain("https://x");
    expect(out).not.toContain("foreignObject");
    expect(out).not.toContain("script");
    expect(out).toContain('href="#ok"');
  });

  it("keeps safe styles and fails closed on parse errors", () => {
    expect(filterChatSvg(`<svg ${NS}><rect style="fill:red"/></svg>`)).toContain("fill:red");
    expect(filterChatSvg("<svg><unclosed></svg>")).toBe("");
  });

  it("filters <style> elements", () => {
    const wrap = (css: string) => `<svg ${NS}><style>${css}</style><rect/></svg>`;
    expect(filterChatSvg(wrap("@import url(https://x/a.css);"))).not.toContain("<style");
    expect(filterChatSvg(wrap(".a{background:url(https://x/b.png)}"))).not.toContain("https://x");
    expect(filterChatSvg(wrap(".a{background:\\75 rl(https://x/b.png)}"))).not.toContain("https://x");
    expect(filterChatSvg(wrap(".a{fill:red} /* open"))).not.toContain("<style");
    expect(filterChatSvg(wrap(".a{fill:url(#g)}"))).toContain("url(#g)");
  });

  it("removes on* attributes, animation elements and remote url() attrs", () => {
    const out = filterChatSvg(
      `<svg ${NS} onload="alert(1)"><set attributeName="href" to="https://x"/>` +
        `<animate attributeName="href" values="https://x"/><rect ONCLICK="a()" fill="url(https://x/f)"/>` +
        `<rect id="k" fill="url(#g)"/></svg>`,
    );
    expect(out).not.toMatch(/onload|onclick|<set|<animate|https:\/\/x/i);
    expect(out).toContain("url(#g)");
  });

  it("removes data: hrefs", () => {
    const out = filterChatSvg(`<svg ${NS}><use href="data:image/svg+xml,abc"/><use xlink:href="data:text/html,x"/></svg>`);
    expect(out).not.toContain("data:");
  });

  it("treats unterminated url( as remote", () => {
    expect(filterChatSvg(`<svg ${NS}><style>.a{background:url(https://x/b.png</style><rect/></svg>`)).not.toContain("https://x");
    expect(filterChatSvg(`<svg ${NS}><rect fill="url(https://x/b.png"/></svg>`)).not.toContain("https://x");
    expect(filterChatSvg(`<svg ${NS}><rect fill="url( '#g'"/></svg>`)).toContain("#g");
  });

  it("drops elements outside the SVG namespace", () => {
    const out = filterChatSvg(
      `<svg ${NS}><g><img xmlns="http://www.w3.org/1999/xhtml" srcset="https://x/s 1x"/>` +
        `<video xmlns="http://www.w3.org/1999/xhtml" poster="https://x/p.png"/>` +
        `<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi></math>` +
        `<foo:bar xmlns:foo="urn:x"/><rect id="keep"/></g></svg>`,
    );
    expect(out).not.toMatch(/<img|<video|<math|foo:bar|https:\/\/x/i);
    expect(out).toContain('id="keep"');
  });

  it("drops srcset, poster, data, action, formaction and ping attributes", () => {
    const out = filterChatSvg(
      `<svg ${NS}><rect srcset="a 1x" poster="p" data="d" action="a" formaction="f" ping="q" id="r"/></svg>`,
    );
    expect(out).not.toMatch(/srcset|poster|\bdata=|action=|ping=/i);
    expect(out).toContain('id="r"');
  });
});
