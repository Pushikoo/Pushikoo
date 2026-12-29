import asyncio
import json
from datetime import timedelta
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest
from lab import fetched
from PIL import Image
from pushikoo_sdk import markdown as md
from sqlalchemy import func, select
from yarl import URL

from pushikoo import downloads, files, markdown, normalization
from pushikoo.models import File, FileBlob, FileRef, Message, SystemSettings
from pushikoo.retention import drop_images
from pushikoo.rpc import now
from pushikoo.settings import Settings


def swatch():
    buf = BytesIO()
    Image.new("RGB", (2, 3)).save(buf, "PNG")
    return buf.getvalue()


@pytest.mark.parametrize(
    "ip",
    [
        "127.0.0.1",
        "::1",
        "10.0.0.1",
        "172.17.0.1",
        "192.168.0.1",
        "169.254.169.254",
        "fe80::1",
        "::ffff:127.0.0.1",
        "0.0.0.0",
        "100.64.1.1",
        "224.0.0.1",
        "fc00::123",
    ],
)
def test_non_public(ip):
    with pytest.raises(downloads.ForbiddenTarget):
        downloads.public(ip)


@pytest.mark.parametrize(
    "url", ["file:///tmp/x", "data:text/plain,hello", "https://user@host/x", "/relative"]
)
async def test_forbidden_url(url):
    with pytest.raises(downloads.ForbiddenTarget):
        await downloads.resolve(URL(url))


async def test_redirect_rechecked_and_proxy(monkeypatch):
    observed = []

    async def lookup(self, host, port, family):
        observed.append(host)
        return [{"host": "8.8.8.8" if host == "public.example" else "127.0.0.1"}]

    monkeypatch.setattr(downloads.aiohttp.resolver.ThreadedResolver, "resolve", lookup)

    class Redirect:
        status = 302
        headers = {"Location": "https://private.example/next"}

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

    def get(self, url, **kw):
        assert not kw["allow_redirects"] and kw["proxy"] == "http://proxy:80"
        return Redirect()

    monkeypatch.setattr(downloads.aiohttp.ClientSession, "get", get)
    with pytest.raises(downloads.ForbiddenTarget):
        await downloads.fetch_image(
            "https://public.example/a",
            SimpleNamespace(https_proxy="http://proxy:80", no_proxy=""),
            SimpleNamespace(image_timeout=1),
        )
    assert observed == ["public.example", "private.example"]


async def test_bounded_stream_and_timeout(monkeypatch):
    async def lookup(self, host, port, family):
        return [{"host": "8.8.8.8"}]

    monkeypatch.setattr(downloads.aiohttp.resolver.ThreadedResolver, "resolve", lookup)

    class Large:
        status = 200
        content_length = None

        async def __aenter__(self):
            self.content = self
            return self

        async def __aexit__(self, *args):
            pass

        def raise_for_status(self):
            pass

        async def iter_chunked(self, size):
            yield b"123"
            await asyncio.sleep(0.01)
            yield b"45"

    monkeypatch.setattr(downloads.aiohttp.ClientSession, "get", lambda *a, **kw: Large())
    for limit, timeout in [(4, 1), (10, 0.001)]:
        with pytest.raises(downloads.DownloadFailure):
            await downloads.fetch_image(
                "http://public.example/a",
                SimpleNamespace(http_proxy="", no_proxy=""),
                SimpleNamespace(image_timeout=timeout, max_upload_bytes=limit),
            )


def test_custom_signed_url_seconds(monkeypatch):
    monkeypatch.setenv("SIGNED_URL_SECONDS", "90")
    monkeypatch.setattr(files.time, "time", lambda: 1_800_000_000)
    state = SimpleNamespace(settings=Settings(_env_file=None))
    url = files.signed_url(state, "https://public.example", uuid4())
    assert int(URL(url).query["exp"]) == 1_800_000_090


async def test_upload_scoping_and_public_url(lab, monkeypatch):
    signed_at = 1_800_000_000
    monkeypatch.setattr(files.time, "time", lambda: signed_at)
    await lab.setup()
    await lab.run()
    await lab.api("system/settings", {"public_base_url": "https://public.example"}, "PATCH")
    uploaded = {}

    async def article(data):
        call_id = data["context"]["call_id"]

        async def upload(name, content, mime, role="getter"):
            return await lab.c.post(
                "/host/files",
                data={"call_id": call_id},
                files={"file": (name, content, mime)},
                headers=lab.auth(role),
            )

        assert (await upload("bad", swatch(), "image/png", "pusher")).status_code == 403
        assert (await upload("bad", b"x", "image/png")).status_code == 422
        for name, content, mime in [("i", swatch(), "image/png"), ("a", b"abc", "text/plain")]:
            r = await upload(name, content, mime)
            assert r.status_code == 201
            uploaded[name] = r.json()
        m = fetched(data["ids"], f"![i]({uploaded['i']['uri']}) [a]({uploaded['a']['uri']})")
        return httpx.Response(200, json={"results": [m]})

    lab.responses["/getter/fetch"] = article
    assert (await lab.run("id"))["status"] == "completed"
    records = await lab.api("files?status=attached")
    assert len(records) == 2
    record = await lab.api("files/" + uploaded["i"]["id"])
    assert record["width"] == 2 and record["height"] == 3 and record["ref_count"] == 2
    assert (await lab.c.get(record["preview_url"])).content == swatch()
    public = record["public_url"]
    assert int(URL(public).query["exp"]) == signed_at + 157_680_000
    assert (await lab.c.get(public)).content == swatch()
    monkeypatch.setattr(files.time, "time", lambda: signed_at + 157_680_000 - 1)
    assert (await lab.c.get(public)).content == swatch()
    monkeypatch.setattr(files.time, "time", lambda: signed_at + 157_680_000)
    assert (await lab.c.get(public)).status_code == 403
    monkeypatch.setattr(files.time, "time", lambda: signed_at)
    assert (await lab.c.get(public + "x")).status_code == 403
    assert (await lab.c.get(public.replace(record["id"], str(uuid4())))).status_code == 403
    assert (
        await lab.c.get("/host/files/" + record["id"], headers=lab.auth("pusher"))
    ).status_code == 404
    await lab.api("system/settings", {"public_base_url": ""}, "PATCH")
    assert (await lab.c.get(public)).status_code == 403
    async with lab.state.sessions() as db:
        policy = await db.get(SystemSettings, 1)
    with pytest.raises(ValueError):
        await markdown.normalize(
            lab.state, policy, "elsewhere", {"body": f"![x]({uploaded['i']['uri']})"}, set(), False
        )
    lab.state.settings.max_upload_bytes = 2
    lab.state.calls["limited"] = ("getter", set())
    assert (
        await lab.c.post(
            "/host/files",
            headers=lab.auth("getter"),
            data={"call_id": "limited"},
            files={"file": ("a", b"123")},
        )
    ).status_code == 413


async def test_remote_image_sdk_html_degrade_and_strict(lab, monkeypatch):
    await lab.setup()
    await lab.run()

    async def image(url, *args):
        if url.endswith("success"):
            return swatch()
        if url.endswith("invalid"):
            return b"not an image"
        raise downloads.DownloadFailure()

    monkeypatch.setattr(markdown, "fetch_image", image)

    async def article(data):
        body = "A <b>literal</b>\n\n![i](https://example.org/success)\n\n![x](https://example.org/invalid) [![y](https://example.org/failure)](https://example.org/post)"
        return httpx.Response(200, json={"results": [fetched(data["ids"], body)]})

    lab.responses["/getter/fetch"] = article
    run = await lab.run("x")
    assert run["status"] == "completed"
    received = lab.sent()[0]
    body = received["message"]["body"]
    assert len(received["context"]["files"]) == 1 and "![i](pushikoo://files/" in body
    assert (
        "[图片：x](https://example.org/invalid)" in body
        and "图片：y" in body
        and "/failure" not in body
    )
    alert = (await lab.api("alerts"))[0]
    assert r"\<b>" in body and alert["kind"] == "image_degraded"
    assert alert["message"] == (
        "2 张图片下载失败，已改为链接：example.org 不是有效图片；example.org 下载失败"
    )
    await lab.api("flows/" + lab.flow, {"image_mode": "strict"}, "PUT")
    failed = await lab.run("fail")
    assert failed["status"] == "failed" and len(lab.sent()) == 1
    assert "图片下载失败：example.org 不是有效图片" in json.dumps(failed, ensure_ascii=False)


@pytest.mark.parametrize(
    "body",
    [
        "![x](file:///a)",
        "[![x][a]](https://a)\n\n[a]: data:image/png;base64,AA==",
        f"[bad](pushikoo://files/{UUID(int=1)})",
    ],
)
async def test_protocol_rejects_forbidden_output(lab, body):
    with pytest.raises(ValueError):
        await markdown.normalize(lab.state, None, "id", {"body": body}, set(), False)


async def test_locked_blob_and_grace(lab):
    state = lab.state
    a, b = await asyncio.gather(
        *(files.store(state, k, k, "text/plain", b"same") for k in ("a", "b"))
    )
    assert a != b
    async with state.sessions.begin() as db:
        assert await db.scalar(select(func.count()).select_from(FileBlob)) == 1
        first = await db.get(File, UUID(a))
        first.created_at = now() - timedelta(days=2)
        second = await db.get(File, UUID(b))
        second.status = "attached"
    assert await files.cleanup(state) == 0
    async with state.sessions.begin() as db:
        assert not await db.get(File, UUID(a))
        f = await db.get(File, UUID(b))
        assert f.unreferenced_at
        blob = await db.get(FileBlob, f.blob_sha256, with_for_update=True)
        path = state.settings.pushikoo_data_dir / blob.storage_path
        assert await files.cleanup(state, now() + timedelta(days=2)) == 0
        assert path.exists()
    reused = await files.store(state, "c", "new", "text/plain", b"same")
    assert await files.cleanup(state) == 0 and path.exists()
    async with state.sessions() as db:
        assert await db.get(File, UUID(reused))
    assert await files.cleanup(state, now() + timedelta(days=3)) == 1
    assert not path.exists()


async def test_images_expire_after_a_year_and_messages_stay(lab):
    state = lab.state
    image, attached, kept = [
        await files.store(state, k, k, mime, data)
        for k, mime, data in (
            ("a", "image/png", swatch()),
            ("b", "text/plain", b"notes"),
            ("c", "image/png", swatch()),
        )
    ]
    old = (
        f"**text** \\*raw\\* [![alt](pushikoo://files/{image})](https://example.com/post)\n\n"
        f"[notes](pushikoo://files/{attached})"
    )
    recent = f"![alt](pushikoo://files/{kept}) ![again](pushikoo://files/{image})"
    ids = [uuid4(), uuid4()]
    async with state.sessions.begin() as db:
        for key, body, days in ((ids[0], old, 366), (ids[1], recent, 364)):
            db.add(
                Message(
                    id=key,
                    source_id=str(key),
                    covers=[str(key)],
                    getter_plugin="p",
                    getter_instance_id=uuid4(),
                    getter_instance_label="p",
                    ts=now(),
                    urls=[],
                    body=body,
                    details=[],
                    extra={},
                    created_at=now() - timedelta(days=days),
                )
            )
            await db.flush()
            await files.attach(db, markdown.file_ids(body), message=key)

    assert await files.cleanup(state) == 0
    async with state.sessions.begin() as db:
        body = (await db.get(Message, ids[0])).body
        assert body.strip() == (
            "**text** \\*raw\\* [（图片已过期）](https://example.com/post)\n\n"
            f"[notes](pushikoo://files/{attached})"
        )
        assert markdown.file_ids(body) == {attached}
        # Sending the old message again needs only files that still exist.
        await files.attach(db, markdown.file_ids(body), message=ids[0])
        assert (await db.get(Message, ids[1])).body == recent
        # The recent message still uses the same image.
        assert await db.scalar(select(FileRef).where(FileRef.file_id == UUID(image)))
        assert not (await db.get(File, UUID(image))).unreferenced_at

    later = now() + timedelta(days=2)
    await files.cleanup(state, later)
    assert await files.cleanup(state, later + timedelta(days=2)) == 1
    async with state.sessions() as db:
        assert list(await db.scalars(select(File.id))) == [UUID(attached)]
        assert "（图片已过期） （图片已过期）" in (await db.get(Message, ids[1])).body


def test_drop_images_keeps_the_rest_of_the_body():
    key, other = uuid4(), uuid4()
    rest = f"# T\n\n- a\n- ![x](pushikoo://files/{other})\n\n`pushikoo://files/{key}`\n"
    assert drop_images(rest, {key}) == rest
    assert drop_images(f"see [photo](pushikoo://files/{key})\n", {key}) == "see photo\n"


@pytest.mark.parametrize(
    "error, reason",
    [
        (TimeoutError(), "下载超时"),
        (downloads.aiohttp.ConnectionTimeoutError(), "下载超时"),
        (downloads.aiohttp.ClientPayloadError(), "下载中断"),
        (downloads.aiohttp.ServerDisconnectedError(), "连接失败"),
        (downloads.socket.gaierror(), "域名解析失败"),
        (downloads.aiohttp.ClientResponseError(None, (), status=403), "HTTP 403"),
    ],
)
async def test_download_failure_names_the_reason(monkeypatch, error, reason):
    async def fail(url):
        raise error

    monkeypatch.setattr(downloads, "resolve", fail)
    with pytest.raises(downloads.DownloadFailure) as caught:
        await downloads.fetch_image(
            "https://example.org/a?token=secret", None, SimpleNamespace(image_timeout=5)
        )
    assert str(caught.value) == reason


PROTOCOL_TESTS = Path(__file__).parents[2] / "protocol" / "markdown-tests"


def test_normalization_profile():
    """protocol/markdown-tests/profile.json and idempotence on the spec examples."""
    suite = json.loads((PROTOCOL_TESTS / "profile.json").read_text(encoding="utf-8"))
    allowed = set(suite["allowed"])
    failures = []
    for case in suite["cases"]:
        uploaded = set()

        def download(url, uploaded=uploaded):
            result = suite["downloads"][url]
            if result:
                uploaded.add(result)
            return result

        try:
            result = normalization.format_once(
                case["markdown"],
                download=download,
                allowed=allowed,
                strict=case.get("strict", False),
            )
        except ValueError:
            if not case.get("reject"):
                raise
            continue
        refs = md.references(
            md.parser(inspect=True).parse(result), allowed | uploaded, normalized=True
        )
        second = normalization.format_once(result, download=download, allowed=refs)
        if case.get("reject") or md.parser().render(result) != case["html"] or second != result:
            failures.append(case["name"])
    assert not failures
    examples = json.loads((PROTOCOL_TESTS / "commonmark.json").read_text("utf-8"))
    examples += json.loads((PROTOCOL_TESTS / "gfm.json").read_text("utf-8"))
    unstable = []
    for case in examples:
        # Syntax only: official examples include relative URLs, not network inputs.
        normalized = normalization.format_once(case["markdown"])
        if normalized != normalization.format_once(normalized):
            unstable.append(case["example"])
    assert not unstable


def test_line_breaks_in_text_become_soft_breaks():
    assert normalization.format_once("a&#10;b &#13;&#10; c") == "a\nb\nc\n"
    assert normalization.format_once("a\\\nb\nc") == "a\\\nb\nc\n"
