"""Refresh the offline CC BY-SA fixtures from their official sources (not run by CI)."""

import hashlib
import html
import json
import re
from pathlib import Path
from urllib.request import urlopen


def fetch(url, digest):
    with urlopen(url, timeout=30) as response:
        raw = response.read()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError(f"Upstream changed; review before updating: {url}")
    return raw.decode()


def save(name, cases):
    Path(__file__).with_name(name).write_text(
        json.dumps(cases, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main():
    spec = fetch(
        "https://spec.commonmark.org/0.31.2/spec.json",
        "d431b29d97b6f73e69d547109cf5081578fac931e72afe95639ebe766c1b2a20",
    )
    save("commonmark.json", json.loads(spec))
    gfm = fetch(
        "https://github.github.com/gfm/",
        "b153d814fdfc8624bb6da7449162c1cd707a637f7d1c1b636eb44b9cf63fa220",
    )
    cases = []
    for name in ("tables", "task-list-items", "strikethrough"):
        section = re.split("<h[12] ", gfm.split(f'id="{name}-extension-"')[1])[0]
        for example in section.split('id="example-')[1:]:
            number = int(example.split('"')[0])
            blocks = re.findall(
                r'<code class="language-(?:markdown|html)">(.*?)</code>',
                example,
                re.DOTALL,
            )
            src, expected = (html.unescape(re.sub(r"<[^>]+>", "", s)) for s in blocks)
            cases.append(
                {"section": name, "example": number, "markdown": src, "html": expected}
            )
    save("gfm.json", cases)


if __name__ == "__main__":
    main()
