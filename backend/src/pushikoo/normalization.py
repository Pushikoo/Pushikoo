"""Body normalization without I/O (protocol/markdown.md §4): HTML to text, image
targets and canonical serialization. The caller supplies the downloader."""

import re

from markdown_it.token import Token
from pushikoo_sdk import markdown as md

_LINE_BREAK = re.compile(r"[ \t]*(?:\r\n|\r|\n)[ \t]*")


def _text(value):
    return Token("text", "", 0, content=value)


def label(image):
    return "".join(
        t.content for t in md.walk(image.children or []) if t.type in ("text", "code_inline")
    )


def _rewrite_inline(tokens, download, strict):
    output = []
    depth = 0
    for token in tokens:
        if token.type == "link_open":
            depth += 1
        elif token.type == "link_close":
            depth -= 1
        if token.type == "html_inline":
            output.append(_text(token.content))
            continue
        if token.type == "image":
            url = token.attrs["src"]
            if token.children:
                token.children = _rewrite_inline(token.children, download, strict)
            if download and not url.startswith("pushikoo://"):
                file_id = download(url)
                if file_id is not None:
                    token.attrs["src"] = f"pushikoo://files/{file_id}"
                elif strict:
                    raise ValueError("Image download failed")
                elif depth:
                    output.append(_text(f"[图片：{label(token)}]"))
                    continue
                else:
                    output.extend(
                        [
                            Token("link_open", "a", 1, attrs={"href": url}),
                            _text("图片：" + label(token)),
                            Token("link_close", "a", -1),
                        ]
                    )
                    continue
        output.append(token)
    # The same text must have the same token boundaries after reparsing.
    merged = []
    for token in output:
        if merged and merged[-1].type == token.type == "text":
            merged[-1].content += token.content
        else:
            merged.append(token)
    # A line break inside text (e.g. from &#10;) is whitespace: a soft break.
    result = []
    for token in merged:
        if token.type != "text" or not _LINE_BREAK.search(token.content):
            result.append(token)
            continue
        for index, piece in enumerate(_LINE_BREAK.split(token.content)):
            if index:
                result.append(Token("softbreak", "br", 0))
            if piece:
                result.append(_text(piece))
    return result


def rewrite(tokens, download=None, strict=False):
    """Turn raw HTML into text and, with a downloader, replace external images."""
    result = []
    for i, token in enumerate(tokens):
        if token.type == "html_block":
            # Do not parse Markdown syntax within the original HTML block.
            inline = Token("inline", "", 0, children=[])
            for line in token.content.rstrip("\n").split("\n"):
                if inline.children:
                    inline.children.append(Token("softbreak", "br", 0))
                inline.children.append(_text(line))
            result.extend(
                [
                    Token("paragraph_open", "p", 1, block=True),
                    inline,
                    Token("paragraph_close", "p", -1, block=True),
                ]
            )
            continue
        if token.type == "inline" and token.children:
            # Only the plugin-generated first checkbox of an annotated item
            # belongs to the task renderer. User-supplied HTML is always text.
            task = (
                i >= 2
                and tokens[i - 2].type == "list_item_open"
                and (tokens[i - 2].attrs.get("class") == "task-list-item")
            )
            offset = 1 if task else 0
            token.children[offset:] = _rewrite_inline(token.children[offset:], download, strict)
        result.append(token)
    return result


def format_once(source, *, download=None, allowed=(), strict=False):
    """One normalization pass. In policy mode the caller supplies a safe downloader."""
    env = {}
    tokens = md.parser(inspect=download is not None).parse(source, env)
    if download is not None:
        md.references(tokens, allowed)
    return md.serialize(rewrite(tokens, download, strict), env)
