from time import monotonic
from typing import Any

import pytest

from lithica.modules.cards import card, image_links
from lithica.tests.modules import cards

TEXT = """![an [alt]](https://images.test/inline?a=1&amp;b=2 "title")
![ref-style][same] ![same][] ![same]
[same]: <https://images.test/ref> 'title'
[unused]: https://images.test/unused
[ordinary](https://images.test/ordinary)
<a href="https://images.test/href">Link</a> https://images.test/bare
<img alt="label" src="  https://images.test/img  "
 srcset="https://images.test/small 1x, https://images.test/large 2x">
<source srcset='https://images.test/narrow 400w, https://images.test/wide 800w'>
<div style="background: url('https://images.test/style')"></div>
<style>p { background: url( https://images.test/css ) }</style>
![direct](lithica:post/19)
<img src='lithica:post/29'>
![ignore](ftp://images.test/ftp) <img src="//images.test/relative">
"""

EXPECTED = [
    "https://images.test/inline?a=1&b=2",
    "https://images.test/ref",
    "https://images.test/img",
    "https://images.test/small",
    "https://images.test/large",
    "https://images.test/narrow",
    "https://images.test/wide",
    "https://images.test/style",
    "https://images.test/css",
]


def test_image_contexts_keep_source_spelling_when_replaced() -> None:
    data = {
        "spec": card.KIND_V3,
        "card": cards.v3_card(first_mes=TEXT),
    }
    assert image_links.collect(data) == (EXPECTED, [19, 29], 0)
    ids = {url: 51 + i for i, url in enumerate(EXPECTED)}
    assert image_links.replace(data, ids) == len(ids)
    expected = TEXT
    for url, id_ in ids.items():
        expected = expected.replace(url.replace("&", "&amp;"), f"lithica:post/{id_}")
    assert data["card"]["data"]["first_mes"] == expected
    assert image_links.collect(data) == ([], [*ids.values(), 19, 29], 0)


# As Sardonyx writes them: clients/sardonyx/src/text/insertPicture.test.tsx.
@pytest.mark.parametrize(
    "written",
    [
        "![](lithica:post/7)",
        "![A lamp, lit](lithica:post/7)",
        r"![a \[b\] c](lithica:post/7)",
        r"![\]( \[](lithica:post/7)",
        r"![back\\slash\\](lithica:post/7)",
        r"![one \` tick](lithica:post/7)",
        '![&lt;img src="x](lithica:post/7)',
        "![&lt;!-- a](lithica:post/7)",
        "![&amp;lt; & &amp;amp;](lithica:post/7)",
        r"![!\[x\](y)](lithica:post/7)",
    ],
)
def test_reads_pictures_with_odd_descriptions(written: str) -> None:
    # what could pair with the description stands after it
    text = f'{written}\n\nAfter ` it > "it" --> it. ![b](lithica:post/8)'
    assert image_links.collect_texts([text]) == ([], [7, 8], 0)


def test_lists_translations_assets_and_limits() -> None:
    target = "https://images.test/"
    long_url = target + "x" * 2048
    data = {
        "spec": card.KIND_V3,
        "card": cards.v3_card(
            first_mes=f"![too long]({long_url})",
            alternate_greetings=[f"![alternate]({target}alternate)"],
            group_only_greetings=[f'<img src="{target}group">'],
            creator_notes_multilingual={"en": f"![note]({target}note)"},
            extensions={"nested": [f"![ignored]({target}extension)"]},
            character_book={"entries": [{"content": f"![book]({target}book)"}]},
            assets=[
                {"uri": target + "asset", "name": f"![name]({target}name)"},
                {"uri": "http://images.test/not-https"},
            ],
        ),
    }
    urls, references, dropped = image_links.collect(data)
    assert urls == [target + name for name in ("alternate", "group", "note", "asset")]
    assert not references and not dropped
    data["card"]["data"]["first_mes"] = " ".join(
        f"![a]({target}{i})" for i in range(503)
    )
    assert image_links.collect(data) == ([target + str(i) for i in range(500)], [], 7)


def test_maximum_text_with_nested_near_matches_is_bounded() -> None:
    text = ("![![[](" * (card.MAX_CARD_SIZE // 8 + 1))[: card.MAX_CARD_SIZE]
    start = monotonic()
    assert list(image_links.in_text(text)) == []
    assert monotonic() - start < 8


def test_entities_in_css_quotes_and_srcset_descriptors_preserve_source() -> None:
    text = (
        '<img srcset="https://images.test/a&#32;1x, https://images.test/b 2x" '
        'style="background: url(&quot; https://images.test/c?a=1&amp;b=2 &quot;)">'
        "<style>/* url(https://images.test/comment) */</style>"
    )
    data = {"spec": card.KIND_V1, "card": {"description": text}}
    urls, _, _ = image_links.collect(data)
    assert urls == [
        "https://images.test/a",
        "https://images.test/b",
        "https://images.test/c?a=1&b=2",
    ]
    assert image_links.replace(data, dict.fromkeys(urls, 4)) == 3
    assert data["card"]["description"] == (
        '<img srcset="lithica:post/4&#32;1x, lithica:post/4 2x" '
        'style="background: url(&quot; lithica:post/4 &quot;)">'
        "<style>/* url(https://images.test/comment) */</style>"
    )


def test_code_and_comments_are_not_image_contexts() -> None:
    text = """`<img src="https://images.test/code">`
<!-- <img src="https://images.test/comment"> -->
```html
<img src="https://images.test/fenced">
```
`![code](https://images.test/markdown)`
<img src="https://images.test/actual">"""
    assert [link.url for link in image_links.in_text(text)] == [
        "https://images.test/actual"
    ]


@pytest.mark.parametrize("spec", [card.KIND_V1, card.KIND_V2, card.KIND_V3])
def test_character_note_is_the_only_text_read_in_extensions(spec: str) -> None:
    target = "https://images.test/"
    extensions = {
        "depth_prompt": {
            "prompt": f"![note]({target}note) ![direct](lithica:post/7)",
            "role": f"![role]({target}role)",
            "more": {"prompt": f"![more]({target}more)"},
        },
        "prompt": f"![other]({target}other)",
    }
    fields: dict[str, Any] = {
        "description": f"![text]({target}text)",
        "extensions": extensions,
        "assets": [{"uri": target + "asset"}],
    }
    data = {
        "spec": spec,
        "card": fields if spec == card.KIND_V1 else {"data": fields},
    }
    urls = [target + name for name in ("text", "note", "asset")]
    assert image_links.collect(data) == (urls, [7], 0)
    assert image_links.replace(data, {target + "note": 5, target + "role": 6}) == 1
    assert extensions["depth_prompt"] == {
        "prompt": "![note](lithica:post/5) ![direct](lithica:post/7)",
        "role": f"![role]({target}role)",
        "more": {"prompt": f"![more]({target}more)"},
    }


@pytest.mark.parametrize(
    "extensions",
    [
        None,
        "https://images.test/a",
        [],
        {"depth_prompt": "![a](https://images.test/a)"},
        {"depth_prompt": ["![a](https://images.test/a)"]},
        {"depth_prompt": {}},
        {"depth_prompt": {"prompt": ["![a](https://images.test/a)"]}},
    ],
)
def test_malformed_character_note_has_no_links(extensions: object) -> None:
    data = {"spec": card.KIND_V3, "card": cards.v3_card(extensions=extensions)}
    assert image_links.collect(data) == ([], [], 0)


IMPORTED = "https://fonts.googleapis.com/css2?family=Lora:wght@400;700&display=swap"
FONT = "https://images.test/font"
PICTURE = "https://images.test/picture"


@pytest.mark.parametrize(
    "rule",
    [
        f"@import url('{IMPORTED}');",
        f'@import url("{IMPORTED}");',
        f"@import url({IMPORTED});",
        f"@IMPORT URL( '{IMPORTED}' ) ;",
        f"@import url('{IMPORTED}') layer(base) supports(display: grid) screen;",
        f"@import/* a; */\n /* b */url('{IMPORTED}');",
        f'@import "{IMPORTED}";',
        f"/* @import url('{IMPORTED}'); */",
        "/* @import */",
        "/* @font-face { */",
        f"@font-face {{ src: url({FONT}), url('{FONT}2') format('woff'), "
        f'url("{FONT}3"); }}',
        f"@FONT-FACE/* {{ */{{ font-family: '}}'; src: url({FONT}) }}",
        # broken: a browser drops the rule and goes on after it
        "@import;",
        f"@import url('{IMPORTED}' ;",
        f"@import url(it's{IMPORTED});",
        f"@import url({IMPORTED}) p {{ color: red }}",
        f'@import "{IMPORTED}\n;',
        "@font-face;",
        f"@font-face {{ a {{ src: url({FONT}) }} src: url({FONT}) }}",
    ],
)
def test_imports_and_fonts_are_not_pictures(rule: str) -> None:
    def styled(url: str) -> str:
        return (
            f"<style>a {{ background: url({url}1) }}\n{rule}"
            f" b {{ background: url('{url}2') }} {rule}"
            f' c {{ background: url("{url}3") }}</style>'
        )

    data = {"spec": card.KIND_V1, "card": {"description": styled(PICTURE)}}
    urls = [f"{PICTURE}{i}" for i in (1, 2, 3)]
    assert image_links.collect(data) == (urls, [], 0)
    archived = {url: 7 for url in (*urls, IMPORTED, FONT, FONT + "2", FONT + "3")}
    assert image_links.replace(data, archived) == 3
    expected = styled(PICTURE)
    for url in urls:
        expected = expected.replace(url, "lithica:post/7")
    assert data["card"]["description"] == expected


@pytest.mark.parametrize(
    "rule", [f"@import url({IMPORTED})", f"@font-face {{ src: url({FONT});"]
)
def test_an_unclosed_rule_ends_with_its_style(rule: str) -> None:
    text = (
        f"<style>{rule} </style><style>a {{ background: url({PICTURE}1) }}</style>"
        f'<p style="{rule}"></p><p style="background: url({PICTURE}2)">'
        f"![a]({PICTURE}3)"
    )
    assert [link.url for link in image_links.in_text(text)] == [
        f"{PICTURE}{i}" for i in (1, 2, 3)
    ]


def test_similar_names_and_style_attributes_keep_their_pictures() -> None:
    text = (
        f"<style>@import-x {{ a: url({PICTURE}1) }}"
        f" @font-face-x {{ a: url({PICTURE}2) }}</style>"
        f"<p style=\"@import url({IMPORTED}); background: url('{PICTURE}3')\">"
    )
    assert [link.url for link in image_links.in_text(text)] == [
        f"{PICTURE}{i}" for i in (1, 2, 3)
    ]


@pytest.mark.parametrize(
    "part",
    [
        "@import ",
        "@import url(",
        '@import url("',
        "@import/*",
        "@import/**/",
        "@import url(a) {",
        "@import;",
        "@font-face{",
        "@font-face{}",
        "@font-face{src:url(a),",
        "url( ",
        " ",
        '\\"',
        "\\'",
        "*",
        "{",
        ";",
    ],
)
@pytest.mark.parametrize("prefix", ["", "url(", '@import "', "@font-face{'", "/*"])
def test_long_hostile_css_is_bounded(prefix: str, part: str) -> None:
    size = 2 * 1024 * 1024
    text = "<style>" + prefix + (part * (size // len(part)))
    start = monotonic()
    assert list(image_links.in_text(text)) == []
    assert monotonic() - start < 8


EMBEDDED_TEXT = """![md](embeded://assets/other/images/1.png "title")
![md2](embedded://assets/other/images/2.png)
![upper](EMBEDED://assets/Other/Upper.PNG)
![entity](embeded://assets/other/a&amp;b.png)
![ref][pic]
[pic]: <EMBEDDED://assets/other/ref.png>
<img src="  embeded://assets/other/img.png  "
 srcset="embedded://assets/other/s1.png 1x, EMBEDED://assets/other/s2.png 2x">
<source srcset="embeded://assets/other/src.png 400w">
<div style="background: url('embedded://assets/other/style.png')"></div>
<style>p { background: url(embeded://assets/other/css.png) }</style>
![ignore-asset](__asset:0)
![empty](embeded://)
"""

EMBEDDED_PATHS = [
    "assets/other/images/1.png",
    "assets/other/images/2.png",
    "assets/Other/Upper.PNG",
    "assets/other/a&b.png",
    "assets/other/ref.png",
    "assets/other/img.png",
    "assets/other/s1.png",
    "assets/other/s2.png",
    "assets/other/src.png",
    "assets/other/style.png",
    "assets/other/css.png",
]


def test_embedded_links_found_only_when_requested() -> None:
    assert list(image_links.in_text(EMBEDDED_TEXT)) == []
    found = list(image_links.in_text(EMBEDDED_TEXT, embedded=True))
    assert [link.embedded for link in found] == EMBEDDED_PATHS
    assert all(link.reference is None for link in found)

    data = {"spec": card.KIND_V3, "card": cards.v3_card(first_mes=EMBEDDED_TEXT)}
    assert image_links.collect(data) == ([], [], 0)
    assert image_links.collect_texts([EMBEDDED_TEXT]) == ([], [], 0)
    assert image_links.all_urls(data) == []
    assert not image_links.is_external("embeded://assets/other/images/1.png")
    assert not image_links.is_external("embedded://assets/other/images/1.png")
    assert not image_links.is_external("EMBEDED://assets/other/images/1.png")

    replaced = image_links.rewrite(
        data,
        lambda link: f"embeded://new/{link.embedded}" if link.embedded else None,
        include_assets=False,
        embedded=True,
    )
    assert replaced == len(EMBEDDED_PATHS)
    text = data["card"]["data"]["first_mes"]
    assert "embeded://new/assets/other/a&b.png" in text
    assert "embeded://new/assets/Other/Upper.PNG" in text
    assert "![ignore-asset](__asset:0)" in text
    assert "![empty](embeded://)" in text


def test_embedded_entity_in_scheme_and_attributes() -> None:
    text = (
        "![e](&#101;mbeded://assets/1.png) "
        '<img src="embeded://assets/a&amp;b.png" '
        'srcset="embedded://assets/c&amp;d.png&#32;1x" '
        'style="background: url(&quot;embeded://assets/e&amp;f.png&quot;)">'
    )
    assert list(image_links.in_text(text)) == []
    found = list(image_links.in_text(text, embedded=True))
    assert [link.embedded for link in found] == [
        "assets/1.png",
        "assets/a&b.png",
        "assets/c&d.png",
        "assets/e&f.png",
    ]
    data = {"spec": card.KIND_V1, "card": {"description": text}}
    assert (
        image_links.rewrite(
            data,
            lambda link: f"embeded://x/{link.embedded}" if link.embedded else None,
            include_assets=False,
            embedded=True,
        )
        == 4
    )
    assert data["card"]["description"] == (
        "![e](embeded://x/assets/1.png) "
        '<img src="embeded://x/assets/a&b.png" '
        'srcset="embeded://x/assets/c&d.png&#32;1x" '
        'style="background: url(&quot;embeded://x/assets/e&f.png&quot;)">'
    )
