"""Same-origin HTTP UI proxy. Only forward explicitly allowed end-to-end headers."""

from http.cookies import SimpleCookie
from urllib.parse import quote, urlencode, urljoin, urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession

from .auth import _bearer, current
from .database import session
from .models import Plugin
from .rpc import invalidate

METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]


async def page_auth(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: AsyncSession = Depends(session),
):
    """Send a signed-out browser to the login page and back, instead of a JSON 401."""
    try:
        return await current(request, credentials=credentials, db=db)
    except HTTPException as exc:
        accept = request.headers.get("accept", "")
        if (
            exc.status_code != 401
            or request.method not in ("GET", "HEAD")
            or "text/html" not in accept
        ):
            raise
        target = request.url.path + ("?" + request.url.query if request.url.query else "")
        raise HTTPException(
            303, "Login required", headers={"Location": "/login?" + urlencode({"next": target})}
        ) from None


router = APIRouter(prefix="/plugins", dependencies=[Depends(page_auth)], include_in_schema=False)


def check_origin(request):
    if (
        request.method != "GET"
        and request.headers.get("origin") != request.app.state.settings.origin
    ):
        raise HTTPException(403, "Invalid Origin")


@router.api_route("/{name}/ui", methods=METHODS)
async def slash(name: str, request: Request):
    check_origin(request)
    return RedirectResponse(
        request.url.path + "/" + ("?" + request.url.query if request.url.query else ""), 308
    )


def location(url, current, prefix):
    dest = urlsplit(urljoin(current, url))
    base = urlsplit(current)
    if (dest.scheme, dest.netloc) != (base.scheme, base.netloc):
        return url
    path = dest.path
    if path == "/ui":
        path = prefix + "/"
    if not path.startswith(prefix + "/") and path != prefix:
        path = prefix + "/" + path.removeprefix("/ui/").lstrip("/")
    return dest._replace(scheme="", netloc="", path=path).geturl()


@router.api_route("/{name}/ui/{path:path}", methods=METHODS)
async def proxy(request: Request, name: str, path: str, db: AsyncSession = Depends(session)):
    check_origin(request)
    if any(part in (".", "..") for part in path.split("/")) or "\\" in path:
        raise HTTPException(400, "Invalid path")
    state = request.app.state
    plugin = await db.get(Plugin, name)
    if not plugin or not plugin.manifest or not plugin.manifest.get("ui"):
        raise HTTPException(404, "UI unavailable")
    token = state.tokens.get(name)
    if not token or plugin.status != "online":
        raise HTTPException(503, "Plugin offline")
    prefix = f"/plugins/{name}/ui"
    url = plugin.url + "/ui/" + quote(path, safe="/")
    if request.url.query:
        url += "?" + request.url.query
    headers = {
        k: v
        for k, v in request.headers.items()
        if k in ("content-type", "accept", "accept-language", "user-agent", "if-none-match")
    }
    headers.update({"authorization": f"Bearer {token}", "x-forwarded-prefix": prefix})
    await db.commit()
    # Isolated client: never carry a plugin's Set-Cookie into another user's request.
    try:
        async with httpx.AsyncClient(timeout=30, trust_env=False) as client:
            res = await client.request(
                request.method,
                url,
                content=await request.body(),
                headers=headers,
                follow_redirects=False,
            )
    except httpx.HTTPError:
        raise HTTPException(502, "UI unavailable") from None
    if res.status_code == 401:
        await invalidate(state, name, token)
    out = Response(
        res.content,
        status_code=res.status_code,
        headers={
            k: v
            for k, v in res.headers.items()
            if k
            in (
                "content-type",
                "content-disposition",
                "cache-control",
                "etag",
                "last-modified",
                "vary",
            )
        },
    )
    if 300 <= res.status_code < 400 and "location" in res.headers:
        out.headers["Location"] = location(res.headers["location"], url, prefix)
    for raw in res.headers.get_list("set-cookie"):
        cookies = SimpleCookie()
        cookies.load(raw)
        for cookie in cookies.values():
            value = cookie["path"] or "/"
            suffix = "" if value == "/ui" else value.removeprefix("/ui/").lstrip("/")
            if ".." in suffix.split("/"):
                suffix = ""
            cookie["path"] = prefix + "/" + suffix
            cookie["domain"] = ""
            out.headers.append("set-cookie", cookie.OutputString())
    return out
