"""One checked, DNS-pinned connection per hop. Never reuse credentials/cookies."""

import asyncio
import ipaddress
import socket
from urllib.request import proxy_bypass_environment

import aiohttp
from yarl import URL


class ForbiddenTarget(ValueError):
    pass


class DownloadFailure(Exception):
    def __init__(self, message="下载失败", *, transient=False):
        super().__init__(message)
        self.transient = transient


def public(ip):
    addr = ipaddress.ip_address(ip)
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    if (
        not addr.is_global
        or addr.is_multicast
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_reserved
    ):
        raise ForbiddenTarget("Non-public image destination")


class Pinned(aiohttp.abc.AbstractResolver):
    def __init__(self, host, answers):
        self.host = host
        self.answers = answers

    async def resolve(self, host, port=0, family=socket.AF_UNSPEC):
        if host != self.host:
            raise ForbiddenTarget("Unexpected host")
        return self.answers

    async def close(self):
        pass


async def resolve(url):
    if (
        url.scheme not in ("http", "https")
        or not url.raw_host
        or url.user is not None
        or url.password is not None
        or "%" in url.raw_host
    ):
        raise ForbiddenTarget("Forbidden image URL")
    # A literal IPv6 address can be unavailable to getaddrinfo on IPv4-only hosts.
    # Reject a private literal before DNS rather than degrading it on lookup failure.
    try:
        literal = ipaddress.ip_address(url.raw_host)
    except ValueError:
        literal = None
    if literal is not None:
        public(str(literal))
    resolver = aiohttp.resolver.ThreadedResolver()
    try:
        answers = await resolver.resolve(url.raw_host, url.port, socket.AF_UNSPEC)
    finally:
        await resolver.close()
    if not answers:
        raise DownloadFailure("域名解析失败", transient=True)
    for record in answers:
        public(record["host"])
    return Pinned(url.raw_host, answers)


async def fetch_image(source, policy, settings):
    try:
        async with asyncio.timeout(settings.image_timeout):
            url = URL(source)
            for _ in range(6):
                resolver = await resolve(url)
                proxy = policy.https_proxy if url.scheme == "https" else policy.http_proxy
                if proxy_bypass_environment(url.raw_host, {"no": policy.no_proxy}):
                    proxy = None
                # With a configured proxy, the proxy, not this client, resolves the final hop.
                connector = aiohttp.TCPConnector(**({} if proxy else {"resolver": resolver}))
                async with aiohttp.ClientSession(
                    connector=connector,
                    trust_env=False,
                    auto_decompress=False,
                    cookie_jar=aiohttp.DummyCookieJar(),
                    headers={"Accept-Encoding": "identity"},
                ) as client:
                    async with client.get(
                        url, allow_redirects=False, proxy=proxy or None
                    ) as response:
                        if response.status in (301, 302, 303, 307, 308):
                            target = response.headers.get("Location")
                            if not target:
                                raise DownloadFailure("重定向缺少地址")
                            url = url.join(URL(target))
                            continue
                        response.raise_for_status()
                        limit = settings.max_upload_bytes
                        if (response.content_length or 0) > limit:
                            raise DownloadFailure("图片过大")
                        result = bytearray()
                        async for chunk in response.content.iter_chunked(65536):
                            if len(result) + len(chunk) > limit:
                                raise DownloadFailure("图片过大")
                            result.extend(chunk)
                        return bytes(result)
            raise DownloadFailure("重定向次数过多")
    except aiohttp.ClientResponseError as exc:
        transient = exc.status in (408, 425, 429) or 500 <= exc.status < 600
        raise DownloadFailure(f"HTTP {exc.status}", transient=transient) from exc
    except (
        aiohttp.ClientConnectionError,
        aiohttp.ClientPayloadError,
        TimeoutError,
        OSError,
    ) as exc:
        if isinstance(exc, TimeoutError):
            reason = "下载超时"
        elif isinstance(exc, (aiohttp.ClientConnectorDNSError, socket.gaierror)):
            reason = "域名解析失败"
        elif isinstance(exc, aiohttp.ClientPayloadError):
            reason = "下载中断"
        else:
            reason = "连接失败"
        raise DownloadFailure(reason, transient=True) from exc
    except ForbiddenTarget:
        raise
    except (aiohttp.ClientError, ValueError) as exc:
        raise DownloadFailure() from exc
