# pushikoo-md-1

Format of the message `body`. "Must" marks interoperability requirements, "should" marks recommendations. The format is versioned separately from the protocol; the host announces the version it accepts as `host.markdown` in the registration response.

## 1. Syntax

The body is one Markdown string. It is neither an HTML fragment nor a list of content blocks. The syntax is [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/) with three extensions from [GFM 0.29-gfm](https://github.github.com/gfm/):

1. [Tables](https://github.github.com/gfm/#tables-extension-): header row, delimiter row and optional data rows, with alignment, inline syntax in cells and escaped pipes.
2. [Strikethrough](https://github.github.com/gfm/#strikethrough-extension-): matching pairs of `~` or `~~`. Three or more consecutive tildes are not a delimiter. Strikethrough cannot span paragraphs.
3. [Task lists](https://github.github.com/gfm/#task-list-items-extension-): `[ ]`, `[x]` or `[X]` at the start of a list item's first paragraph. State and nesting are preserved. The markers do not count as raw HTML from the author.

GFM extended autolinks are disabled. A bare `https://example.org` is text; `<https://example.org>` and `[example](https://example.org)` are links. Markdown, HTML and addresses in code spans and code blocks are literal and never trigger a download.

Other extensions such as footnotes, math and front matter are not interpreted, and no metadata is extracted from them. Their markup is ordinary input, in which valid CommonMark still applies: `---` can still be a thematic break. Producers must escape Markdown metacharacters in text that should appear literally and must not insert unescaped upstream text into the body. The source text `*new event*` becomes `\*new event\*`. In JSON, the backslashes must be escaped as well.

## 2. Raw HTML

The host must identify raw HTML nodes by parsing and convert each **entire** node to plain text. It must not execute, drop or pass through HTML. The content of an HTML block is not interpreted as Markdown. Inline opening and closing tags are converted separately, and the Markdown between them keeps its meaning. Serialization must escape characters that could form tags or other syntax again.

```markdown
A <b>notice</b>

<div>
**not bold**
</div>
```

One valid result:

```markdown
A \<b>notice\</b>

\<div>
\*\*not bold\*\*
\</div>
```

Consumers that render HTML must still encode text and attributes, check link targets and never inject the body as HTML. An `<img>` tag is text, not a Markdown image.

## 3. Files and addresses

Files are referenced by their logical file UUID with hyphens, not by blob hash, disk path or deployment domain. A reference must not have query parameters, a fragment or additional path segments.

```markdown
![photo](pushikoo://files/b17f233a-fc5e-4eb8-b27b-8478a42f825a)
[report.pdf](pushikoo://files/951a7bb0-b343-4aad-b782-c470487d22d1)
```

- Images use image syntax, other attachments use link syntax. Each `pushikoo://` reference must point to a **file uploaded during the current call** or a **file already referenced by the input message**. Files of other messages or calls, or knowledge of a UUID, give no permission. An invalid reference fails the node.
- Getters and processers may output absolute HTTP(S) addresses of publicly downloadable images; HTTPS is recommended. Images that need a referrer, cookie or similar, and all attachments, must be uploaded with `POST /host/files` first and referenced by the returned `uri`. Ordinary external links stay links and are not downloaded.
- `file:`, `data:` and other schemes, relative, protocol-relative and empty addresses are not allowed for images. They fail the node; the fallback for failed downloads does not apply. The check covers the image target after parsing and reference expansion, including images in links, reference-style images, letter case variants and schemes decoded from character entities. Do not rely on a parser's default link filter, which can silently turn a forbidden image into text.
- After normalization, all images and stored attachments have the form `pushikoo://files/<uuid>`. `context.files` contains the files referenced by the input body, keyed by UUID. `internal_url` requires the session token. `public_url` is an optional signed address with limited validity, used without the token. Neither may replace the file reference in the body.

## 4. Normalization

The host performs these steps after **every** getter and processer that produces a message, before storing the message or passing it on. A drop has no body.

1. Parse according to §1 and convert HTML according to §2. Check the resulting image targets and all file references, including the targets of reference-style links.
2. Download external images. Only HTTP(S) is allowed, and the resolved address must not be private, loopback or link-local. Every redirect is checked again. A forbidden target must fail and must not fall back to a clickable link. If a system proxy is configured, download through it; the proxy is then responsible for egress. Limit time and size, and verify that the content is an image.
3. Store a downloaded image in the host's file library and replace only the image target. Keep the description and any surrounding link. If an image and a link share a reference definition, the link must not change. The new file is pending for the current `call_id` and becomes attached when a message or flow item refers to it. Sharing a blob by SHA-256 does not mean sharing a logical ID.
4. If the download from an allowed address fails, apply §5. A failure in strict mode does not produce a message.
5. Serialize to canonical Markdown: escape text, preserve links and code boundaries, then check the references and final image addresses. Normalization must be idempotent. Applying it to its own output and valid references yields the identical string, downloads nothing again and assigns no new IDs. Line breaks and the choice between reference and inline style in the original input need not be preserved.

## 5. Failed downloads

By default, each failed download raises an alert and is replaced by a link, so that no external image reaches the next node. In strict mode the node fails and can be retried.

| Input | Default result (illustrative) |
|---|---|
| `![photo](https://img.example/a)` | `[图片：photo](https://img.example/a)` |
| `[![photo](https://img.example/a)](https://example.org/post)` | `[\[图片：photo\]](https://example.org/post)` |

The second result keeps only the outer link, with the literal text `[图片：photo]`, because links cannot be nested. The description must be escaped as text. Other escapes that produce the same text node are allowed.

## 6. Test data

`markdown-tests/commonmark.json` and `gfm.json` are **parser** cases. They contain raw HTML and relative addresses that are not valid as protocol image input. `profile.json` contains **protocol** cases with existing files, simulated downloads and the expected rendering or rejection. The HTML in them shows node semantics and is not a wire format. Download egress, content verification, persistence and alerts are implemented and tested by the host. The conformance checker does not access external addresses in a body.
