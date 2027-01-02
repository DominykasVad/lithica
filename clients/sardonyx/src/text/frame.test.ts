/**
 * The frame of styled card text, public/frame/card-text.html: its policy
 * names its script by hash, and the script does what it should with what
 * it is sent. The script is run here as served, against a document of its
 * own and a stand-in for the page that embeds it.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  frameImageMap,
  HEIGHT_MESSAGE,
  hasLinkedImage,
  heightFrom,
  imageHosts,
  joinHosts,
  linkedImageCount,
  MAX_HEIGHT,
  MIN_HEIGHT,
  needsFrame,
  styledHtml,
  toHtml,
} from "./styled";

const root = path.join(import.meta.dirname, "../..");
const page = readFileSync(path.join(root, "public/frame/card-text.html"), "utf8");
const nginx = readFileSync(path.join(root, "nginx.conf.template"), "utf8");
const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  (m) => m[1] ?? "",
);

describe("the frame's policy", () => {
  it("says its colour scheme, the one the page gives the frame (else it is opaque)", () => {
    expect(page).toContain(":root { color-scheme: light; }");
  });

  it("has one inline script and nothing that loads another", () => {
    expect(scripts).toHaveLength(1);
    expect(page).not.toMatch(/<script[^>]*\bsrc=/i);
  });

  it("names that script by its hash, in both policies, and nothing else may run", () => {
    // what a browser hashes: the text between the tags, as UTF-8
    const hash = createHash("sha256")
      .update(scripts[0] ?? "", "utf8")
      .digest("base64");
    const policies = [
      ...nginx.matchAll(
        /map "" \$(frame_csp|frame_images_csp) \{\s*default "([^"]+)";/g,
      ),
    ];
    expect(policies.map((m) => m[1])).toEqual(["frame_csp", "frame_images_csp"]);
    for (const [, name, policy] of policies) {
      const directives = Object.fromEntries(
        (policy ?? "").split(";").map((one) => {
          const [key = "", ...values] = one.trim().split(/\s+/);
          return [key, values.join(" ")];
        }),
      );
      // if this fails after a change of the frame's script: put the new
      // hash into both policies of nginx.conf.template
      expect(directives["script-src"], name).toBe(`'sha256-${hash}'`);
      expect(directives["default-src"]).toBe("'none'");
      expect(directives["style-src"]).toBe("'unsafe-inline'");
      expect(directives["frame-ancestors"]).toBe("'self'");
      expect(directives["connect-src"]).toBeUndefined();
      expect(policy).not.toMatch(/unsafe-eval|unsafe-hashes|form-action|base-uri/);
      expect(directives.sandbox).toBe(
        "allow-scripts allow-popups allow-popups-to-escape-sandbox",
      );
      const images = name === "frame_images_csp";
      const hostPrefix = "$\u007bframe_image_source}";
      expect(directives["img-src"]).toBe(
        images ? `${hostPrefix}https: data:` : `${hostPrefix}data:`,
      );
      expect(directives["font-src"]).toBe(images ? "https: data:" : "data:");
    }
    expect(nginx).toMatch(
      /map \$http_host \$frame_image_host \{[\s\S]*?"~\^\[A-Za-z0-9\.-]\+\(:?\[0-9]\{1,5\}\)\?\$" \$http_host;[\s\S]*?"~\^\\\[\[0-9A-Fa-f:\.]\+\\]\(:?\[0-9]\{1,5\}\)\?\$" \$http_host;[\s\S]*?default "";/,
    );
    expect(nginx).toMatch(
      /map \$frame_image_host \$frame_image_source \{\s*"" "";\s*default "\$frame_image_host\/data\/posts\/ ";/,
    );
  });

  it("is sent with each of the frame's two paths, and the app's own is no weaker", () => {
    expect(nginx).toMatch(
      /location = \/frame\/card-text\.html \{[^}]*Content-Security-Policy \$frame_csp always;/,
    );
    expect(nginx).toMatch(
      /location = \/frame\/card-text-images\.html \{[^}]*Content-Security-Policy \$frame_images_csp always;[^}]*try_files \/frame\/card-text\.html =404;/,
    );
    expect(nginx).toContain(
      `default "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";`,
    );
  });
});

/** The frame's script, run in a document of its own; what it posted. */
function frame() {
  const document = window.document.implementation.createHTMLDocument("frame");
  const posted: { message: unknown; target: string }[] = [];
  const parent = {
    postMessage: (message: unknown, target: string) => posted.push({ message, target }),
  };
  const listeners: ((event: { source: unknown; data: unknown }) => void)[] = [];
  const frameWindow = {
    parent,
    addEventListener: (_type: string, listener: (typeof listeners)[number]) =>
      listeners.push(listener),
  };
  new Function("window", "document", scripts[0] ?? "")(frameWindow, document);
  const send = (data: unknown, source: unknown = parent) => {
    for (const listener of listeners) {
      listener({ source, data });
    }
  };
  return { document, posted, send, parent };
}

describe("the frame's script", () => {
  it("shows what the page sends, and says how high it is", () => {
    const { document, posted, send } = frame();
    send({ type: "sardonyx-card-text", html: "<p>Hello <b>there</b></p>" });
    expect(document.body.innerHTML).toBe("<p>Hello <b>there</b></p>");
    expect(posted).toEqual([
      { message: { type: "sardonyx-card-text-height", height: 0 }, target: "*" },
    ]);
  });

  it("takes nothing from anyone but the page that embeds it", () => {
    const { document, send } = frame();
    send({ type: "sardonyx-card-text", html: "<p>forged</p>" }, {});
    send({ type: "sardonyx-card-text", html: "<p>forged</p>" }, null);
    send({ type: "other", html: "<p>forged</p>" });
    send({ type: "sardonyx-card-text", html: 42 });
    send("sardonyx-card-text");
    expect(document.body.textContent).not.toContain("forged");
  });

  it("drops what could run, fetch or navigate, and every inline handler", () => {
    const { document, send } = frame();
    send({
      type: "sardonyx-card-text",
      html: `<style>.a{color:red}</style><script>alert(1)</script>
        <meta http-equiv="refresh" content="0;url=https://evil.example/">
        <base href="https://evil.example/"><link rel="dns-prefetch" href="//evil.example">
        <iframe src="https://evil.example/"></iframe><object data="x"></object><embed src="x">
        <img src="x" onerror="alert(2)" onload="alert(3)" alt="pic">
        <div onclick="alert(4)" class="a">kept</div>`,
    });
    const body = document.body;
    expect(
      body.querySelector("script, meta, base, link, iframe, object, embed"),
    ).toBeNull();
    expect(body.innerHTML).not.toMatch(/\son[a-z]+=/i);
    // what is the card's own look is kept
    expect(body.querySelector("style")?.textContent).toBe(".a{color:red}");
    expect(body.querySelector("img")?.getAttribute("alt")).toBe("pic");
    expect(body.querySelector("div.a")?.textContent).toBe("kept");
  });

  it("opens a web link in a new tab, without its opener or referrer; any other is no link", () => {
    const { document, send } = frame();
    send({
      type: "sardonyx-card-text",
      html: `<a href="https://example.com/a" target="_self" rel="opener">web</a>
        <a href=" javascript:alert(1)" target="_top">script</a>
        <a href="data:text/html,x">data</a><a href="/posts/1">relative</a>`,
    });
    const [web, ...others] = [...document.body.querySelectorAll("a")];
    expect(web?.getAttribute("target")).toBe("_blank");
    expect(web?.getAttribute("rel")).toBe("noopener noreferrer nofollow ugc");
    for (const link of others) {
      expect(link.hasAttribute("href")).toBe(false);
      expect(link.hasAttribute("target")).toBe(false);
    }
  });

  it("takes the page's colours, and nothing that would be more than a colour", () => {
    const { document, send } = frame();
    send({
      type: "sardonyx-card-text",
      html: "",
      theme: {
        foreground: "#f6f1ea",
        link: "red; background: url(x)",
        font: "Inter, sans-serif",
      },
    });
    const style = document.documentElement.style;
    expect(style.getPropertyValue("--sx-foreground")).toBe("#f6f1ea");
    expect(style.getPropertyValue("--sx-font")).toBe("Inter, sans-serif");
    expect(style.getPropertyValue("--sx-link")).toBe("");
  });

  it("does nothing when it is not in a frame", () => {
    const document = window.document.implementation.createHTMLDocument("top");
    const self = { addEventListener: vi.fn() } as Record<string, unknown>;
    self.parent = self;
    new Function("window", "document", scripts[0] ?? "")(self, document);
    expect(self.addEventListener).not.toHaveBeenCalled();
  });

  it("replaces mapped image URLs in src, srcset, background, style attributes, and style elements", () => {
    const { document, send } = frame();
    send({
      type: "sardonyx-card-text",
      html: `<style>
          .a { background: url(https://cdn.example/css.png); }
          .b { background-image: url('https://cdn.example/other.png'); }
          /* url(https://cdn.example/css.png) */
          .c::after { content: "url(https://cdn.example/css.png)"; }
        </style>
        <img id="i1" src="  https://cdn.example/one.png  " alt="one">
        <img id="i2" src="lithica:post/42" alt="ref">
        <img id="i3" src="https://cdn.example/unmapped.png" alt="keep">
        <img id="i4" srcset="https://cdn.example/s1.png 1x, https://cdn.example/w_100,h_100/s2.png 2x, https://cdn.example/keep.png 3x">
        <picture><source id="s1" srcset="https://cdn.example/s1.png 400w"></picture>
        <table id="t1" background="https://cdn.example/bg.png"></table>
        <div id="d1" style="background: url('https://cdn.example/inline.png') no-repeat"></div>`,
      images: {
        "https://cdn.example/one.png": "/data/posts/1_a.png?e=100&s=sig1",
        "lithica:post/42": "/data/posts/42_b.webp",
        "https://cdn.example/s1.png": "/data/posts/2_c.png",
        "https://cdn.example/w_100,h_100/s2.png": "/data/posts/3_d.png",
        "https://cdn.example/bg.png": "/data/posts/4_e.png",
        "https://cdn.example/inline.png": "/data/posts/5_f.png",
        "https://cdn.example/css.png": "/data/posts/6_g.png",
      },
    });
    expect(document.getElementById("i1")?.getAttribute("src")).toBe(
      "/data/posts/1_a.png?e=100&s=sig1",
    );
    expect(document.getElementById("i2")?.getAttribute("src")).toBe(
      "/data/posts/42_b.webp",
    );
    expect(document.getElementById("i3")?.getAttribute("src")).toBe(
      "https://cdn.example/unmapped.png",
    );
    expect(document.getElementById("i4")?.getAttribute("srcset")).toBe(
      "/data/posts/2_c.png 1x, /data/posts/3_d.png 2x, https://cdn.example/keep.png 3x",
    );
    expect(document.getElementById("s1")?.getAttribute("srcset")).toBe(
      "/data/posts/2_c.png 400w",
    );
    expect(document.getElementById("t1")?.getAttribute("background")).toBe(
      "/data/posts/4_e.png",
    );
    expect(document.getElementById("d1")?.getAttribute("style")).toBe(
      'background: url("/data/posts/5_f.png") no-repeat',
    );
    const css = document.body.querySelector("style")?.textContent ?? "";
    expect(css).toContain('url("/data/posts/6_g.png")');
    expect(css).toContain("url('https://cdn.example/other.png')");
    expect(css).toContain("/* url(https://cdn.example/css.png) */");
    expect(css).toContain('content: "url(https://cdn.example/css.png)"');
  });

  it("refuses unsafe local URLs and non-object images maps", () => {
    const { document, send } = frame();
    const tooLong = `/data/posts/${"a".repeat(2040)}.png`;
    send({
      type: "sardonyx-card-text",
      html: `<img id="a" src="https://cdn.example/a.png">
        <img id="b" src="https://cdn.example/b.png">
        <img id="c" src="https://cdn.example/c.png">
        <img id="d" src="https://cdn.example/d.png">
        <img id="e" src="https://cdn.example/e.png">
        <img id="f" src="https://cdn.example/f.png">
        <img id="g" src="https://cdn.example/g.png">`,
      images: {
        "https://cdn.example/a.png": "/data/generated-thumbnails/1.jpg",
        "https://cdn.example/b.png": "/data/posts/../api/info",
        "https://cdn.example/c.png": "/data/posts//evil.example/1.png",
        "https://cdn.example/d.png": "/data/posts/a\\b.png",
        "https://cdn.example/e.png": "https://cdn.example/data/posts/1.png",
        "https://cdn.example/f.png": tooLong,
        "https://cdn.example/g.png": 123,
      },
    });
    for (const id of ["a", "b", "c", "d", "e", "f", "g"]) {
      expect(document.getElementById(id)?.getAttribute("src")).toBe(
        `https://cdn.example/${id}.png`,
      );
    }

    // Non-object images values are ignored without error.
    for (const bad of [null, "nope", 42, ["x"]]) {
      send({
        type: "sardonyx-card-text",
        html: '<img id="ok" src="https://cdn.example/ok.png">',
        images: bad,
      });
      expect(document.getElementById("ok")?.getAttribute("src")).toBe(
        "https://cdn.example/ok.png",
      );
    }
  });
});

describe("the page's side", () => {
  const frameWindow = { name: "the frame" } as unknown as Window;
  const message = (data: unknown, source: unknown = frameWindow) =>
    new MessageEvent("message", { data, source: source as Window });

  it("takes a height from the frame only", () => {
    expect(
      heightFrom(message({ type: HEIGHT_MESSAGE, height: 240 }), frameWindow),
    ).toBe(240);
    // another window, or none
    expect(
      heightFrom(message({ type: HEIGHT_MESSAGE, height: 240 }, window), frameWindow),
    ).toBeNull();
    expect(heightFrom(message({ type: HEIGHT_MESSAGE, height: 240 }), null)).toBeNull();
  });

  it("takes nothing but a height that is a number", () => {
    for (const data of [
      { type: HEIGHT_MESSAGE, height: "240" },
      { type: HEIGHT_MESSAGE, height: Number.NaN },
      { type: HEIGHT_MESSAGE, height: Number.POSITIVE_INFINITY },
      { type: HEIGHT_MESSAGE },
      { type: "navigate", height: 240 },
      "240",
      null,
    ]) {
      expect(heightFrom(message(data), frameWindow)).toBeNull();
    }
  });

  it("clamps the height", () => {
    expect(heightFrom(message({ type: HEIGHT_MESSAGE, height: -5 }), frameWindow)).toBe(
      MIN_HEIGHT,
    );
    expect(
      heightFrom(message({ type: HEIGHT_MESSAGE, height: 1e9 }), frameWindow),
    ).toBe(MAX_HEIGHT);
    expect(
      heightFrom(message({ type: HEIGHT_MESSAGE, height: 99.4 }), frameWindow),
    ).toBe(99);
  });

  it("filters frameImageMap to relative /data/posts/ and same-origin /data/posts/ URLs only", () => {
    const input = new Map([
      ["https://cdn.example/rel.png", "/data/posts/1_a.png?e=1&s=abc"],
      ["https://cdn.example/noslash.png", "data/posts/1_b.png?e=1&s=def"],
      [
        "https://cdn.example/same.png",
        "https://site.example/data/posts/2_b.png?e=2&s=xyz",
      ],
      ["https://cdn.example/foreign.png", "https://other.example/data/posts/3_c.png"],
      ["https://cdn.example/thumb.png", "/data/generated-thumbnails/4.jpg"],
      ["https://cdn.example/api.png", "/api/info"],
      ["https://cdn.example/traversal.png", "/data/posts/../secret.png"],
      ["https://cdn.example/proto.png", "//site.example/data/posts/5.png"],
    ]);
    expect(frameImageMap(input, "https://site.example")).toEqual({
      "https://cdn.example/rel.png": "/data/posts/1_a.png?e=1&s=abc",
      "https://cdn.example/noslash.png": "/data/posts/1_b.png?e=1&s=def",
      "https://cdn.example/same.png": "/data/posts/2_b.png?e=2&s=xyz",
    });
  });
});

describe("the image hosts of a card", () => {
  it("are read from img src, srcset, CSS url() and Markdown pictures, https only, once each", () => {
    expect(
      imageHosts([
        `<img src="https://a.example/1.png"><img src='https://b.example/2.png'>`,
        `<img srcset="https://c.example/s.png 1x, https://d.example/l.png 2x">`,
        `<div style="background: url('https://e.example/bg.jpg')"></div><style>@font-face{src:url(https://f.example/f.woff2)}</style>`,
        `![pic](https://g.example/p.png "title") <img src=https://a.example/again.png>`,
        `<table background="//h.example/t.png">`,
        // not loaded by the frame: not https, or not of another site
        `<img src="http://i.example/x.png"><img src="/data/x.png"><img src="data:image/png;base64,AA">`,
      ]).hosts,
    ).toEqual([
      "a.example",
      "b.example",
      "c.example",
      "d.example",
      "e.example",
      "f.example",
      "g.example",
      "h.example",
    ]);
  });

  it("are none for text without pictures", () => {
    expect(imageHosts(["Just *words*, and a [link](https://x.example)."])).toEqual({
      hosts: [],
      pictures: false,
      fonts: false,
    });
  });

  it("leaves out URLs present in the card's archived map", () => {
    const archived = new Map([
      ["https://a.example/1.png", "/data/posts/1.png"],
      ["https://b.example/2.png?x=1&y=2", "/data/posts/2.png"],
    ]);
    expect(
      imageHosts(
        [
          '<img src="https://a.example/1.png">',
          '<img src="https://b.example/2.png?x=1&amp;y=2">',
          "![kept](https://c.example/3.png)",
          "![second on a](https://a.example/other.png)",
        ],
        archived,
      ).hosts,
    ).toEqual(["c.example", "a.example"]);

    expect(imageHosts(['<img src="https://a.example/1.png">'], archived).hosts).toEqual(
      [],
    );
  });
});

describe("the hosts of several texts", () => {
  it("are joined, once each and sorted, with what any of them loads", () => {
    const pictures = {
      hosts: ["b.example", "a.example"],
      pictures: true,
      fonts: false,
    };
    const fonts = { hosts: ["c.example", "a.example"], pictures: false, fonts: true };
    const none = { hosts: [], pictures: false, fonts: false };
    expect(joinHosts([])).toEqual(none);
    expect(joinHosts([none, fonts])).toEqual({
      ...fonts,
      hosts: ["a.example", "c.example"],
    });
    expect(joinHosts([pictures, none, fonts])).toEqual({
      hosts: ["a.example", "b.example", "c.example"],
      pictures: true,
      fonts: true,
    });
  });
});

describe("stylesheets and fonts in a card", () => {
  // the same cases as the server's test_card_image_links.py
  const imported =
    "https://fonts.googleapis.com/css2?family=Lora:wght@400;700&display=swap";
  const font = "https://font.example/f";
  const picture = "https://pic.example/p";
  const both = ["pic.example", "font.example"];

  it.each([
    [`@import url('${imported}');`, false],
    [`@import url("${imported}");`, false],
    [`@import url(${imported});`, false],
    [`@IMPORT URL( '${imported}' ) ;`, false],
    [`@import url('${imported}') layer(base) supports(display: grid) screen;`, false],
    [`@import/* a; */\n /* b */url('${imported}');`, false],
    [`@import "${imported}";`, false],
    [`/* @import url('${imported}'); */`, false],
    ["/* @import */", false],
    ["/* @font-face { */", false],
    [
      `@font-face { src: url(${font}), url('${font}2') format('woff'), url("${font}3"); }`,
      true,
    ],
    [`@FONT-FACE/* { */{ font-family: '}'; src: url(${font}) }`, true],
    // broken: a browser drops the rule and goes on after it
    ["@import;", false],
    [`@import url('${imported}' ;`, false],
    [`@import url(it's${imported});`, false],
    [`@import url(${imported}) p { color: red }`, false],
    [`@import "${imported}\n;`, false],
    ["@font-face;", false],
    [`@font-face { a { src: url(${font}) } src: url(${font}) }`, true],
  ])("are no pictures, and hide none around them: %s", (rule, fonts) => {
    const text =
      `<style>a { background: url(${picture}1) }\n${rule}` +
      ` b { background: url('${picture}2') } ${rule}` +
      ` c { background: url("${picture}3") }</style>`;
    expect(linkedImageCount(text)).toBe(3);
    expect(hasLinkedImage([text])).toBe(true);
    expect(imageHosts([text])).toEqual({
      hosts: fonts ? both : ["pic.example"],
      pictures: true,
      fonts,
    });
    const alone = `<style>${rule}</style>`;
    expect(linkedImageCount(alone)).toBe(0);
    expect(hasLinkedImage([alone])).toBe(false);
    expect(imageHosts([alone])).toEqual({
      hosts: fonts ? ["font.example"] : [],
      pictures: false,
      fonts,
    });
  });

  it.each([`@import url(${imported})`, `@font-face { src: url(${font});`])(
    "end with their style when unclosed: %s",
    (rule) => {
      const text =
        `<style>${rule} </style><style>a { background: url(${picture}1) }</style>` +
        `<p style="${rule}"></p><p style="background: url(${picture}2)">` +
        `![a](${picture}3)`;
      expect(linkedImageCount(text)).toBe(3);
    },
  );

  it("leave similar names and style attributes their pictures", () => {
    const text =
      `<style>@import-x { a: url(${picture}1) } @font-face-x { a: url(${picture}2) }</style>` +
      `<p style="@import url(${imported}); background: url('${picture}3')">`;
    expect(linkedImageCount(text)).toBe(3);
    expect(imageHosts([text]).hosts).toEqual(["pic.example"]);
  });

  it.each([
    "<style",
    "<style>",
    "style=",
    "style='",
    "@import ",
    "@import url(",
    '@import url("',
    "@import/*",
    "@import/**/",
    "@import url(a) {",
    "@font-face{",
    "@font-face{}",
    "@font-face{src:url(a),",
    '\\"',
    "\\'",
    "{",
    ";",
  ])("take linear time in long hostile text: %s", (part) => {
    const many = part.repeat(Math.ceil(500_000 / part.length));
    for (const prefix of ["", "url(", '@import "', "@font-face{'", "/*"]) {
      const start = performance.now();
      expect(hasLinkedImage([`<style>${prefix}${many} url(`])).toBe(false);
      expect(performance.now() - start).toBeLessThan(2_000);
    }
  });
});

describe("what goes into the frame", () => {
  it("is the Markdown made HTML, the card's HTML as written, macros marked", () => {
    const html = styledHtml(
      '*{{char}}* smiles.\n\n<div class="box" style="color:red">Hi <b>{{user}}</b></div>\n\n![x](https://a.example/x.png)',
    );
    expect(html).toBe(
      '<div class="sx-markdown"><p><em><span class="sx-macro" data-macro="">{{char}}</span></em> smiles.</p>\n<div class="box" style="color:red">Hi <b>{{user}}</b></div>\n<p><img src="https://a.example/x.png" alt="x"></p></div>',
    );
  });

  it("escapes what is text", () => {
    expect(
      toHtml({
        type: "element",
        tagName: "a",
        properties: { href: 'https://x.example/?a=1&b="2"', className: ["one", "two"] },
        children: [{ type: "text", value: "1 < 2 & 3 > 2" }],
      }),
    ).toBe(
      '<a href="https://x.example/?a=1&amp;b=&quot;2&quot;" class="one two">1 &lt; 2 &amp; 3 &gt; 2</a>',
    );
  });

  it("is used for text with HTML or pictures only", () => {
    expect(needsFrame("<div>x</div>")).toBe(true);
    expect(needsFrame("a ![p](https://a.example/p.png)")).toBe(true);
    expect(needsFrame("*just* Markdown, a < b and {{user}}")).toBe(false);
  });

  it("is not used for made-up tags only", () => {
    for (const text of [
      "<Nora>\n- tall\n</Nora>",
      '<Nora age="30" note="<b>"/> <USER> <my-note>',
      "<title-card>",
      "<https://a.example>",
    ]) {
      expect(needsFrame(text), text).toBe(false);
    }
    for (const text of [
      "<Nora><b>tall</b></Nora>",
      "<Nora>\n<BR/>",
      "a <y and <br> z",
      "</div>",
      "<svg><linearGradient id='a'>",
      "<Nora> ![p](https://a.example/p.png)",
    ]) {
      expect(needsFrame(text), text).toBe(true);
    }
  });

  it("rewrites non-ASCII, spaced, uppercase-prefix and literal-% CHARX addresses in Styled without loading unmapped ones", () => {
    const map = new Map<string, string>([
      ["embeded://assets/other/image/Лампа.png", "/data/posts/10.png"],
      ["embedded://assets/other/image/Лампа.png", "/data/posts/10.png"],
      ["embeded://assets/other/image/a b.png", "/data/posts/11.png"],
      ["embedded://assets/other/image/a b.png", "/data/posts/11.png"],
      ["embeded://assets/other/image/3.png", "/data/posts/12.png"],
      ["embedded://assets/other/image/3.png", "/data/posts/12.png"],
      ["embeded://assets/other/image/50%.png", "/data/posts/13.png"],
      ["embedded://assets/other/image/50%.png", "/data/posts/13.png"],
      ["https://cdn.example/a b.png", "/data/posts/14.png"],
    ]);
    const text = [
      "![cyrillic](embeded://assets/other/image/Лампа.png)",
      "![space](<embeded://assets/other/image/a b.png>)",
      "![upper](EMBEDED://assets/other/image/3.png)",
      "![ascii](embeded://assets/other/image/3.png)",
      "![percent-md](embeded://assets/other/image/50%.png)",
      '<img src="EMBEDED://assets/other/image/50%.png" alt="percent-html">',
      "![malformed](embeded://assets/other/image/bad%ZZ.png)",
      "![unmapped](embeded://assets/other/image/missing.png)",
      "![web-encoded](https://cdn.example/a%20b.png)",
    ].join("\n\n");

    const html = styledHtml(text);
    const images = frameImageMap(map, "https://site.test", html);
    const { document, send } = frame();
    send({ type: "sardonyx-card-text", html, images });

    const srcOf = (alt: string) =>
      document.querySelector(`img[alt="${alt}"]`)?.getAttribute("src");
    expect(srcOf("cyrillic")).toBe("/data/posts/10.png");
    expect(srcOf("space")).toBe("/data/posts/11.png");
    expect(srcOf("upper")).toBe("/data/posts/12.png");
    expect(srcOf("ascii")).toBe("/data/posts/12.png");
    expect(srcOf("percent-md")).toBe("/data/posts/13.png");
    expect(srcOf("percent-html")).toBe("/data/posts/13.png");
    // Malformed % does not throw, and unmapped / non-embedded encoded URLs stay unrewritten.
    expect(srcOf("malformed")).not.toMatch(/^\/data\/posts\//);
    expect(srcOf("unmapped")).not.toMatch(/^\/data\/posts\//);
    expect(srcOf("web-encoded")).toBe("https://cdn.example/a%20b.png");
  });
});
