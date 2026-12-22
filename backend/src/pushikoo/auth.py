import logging
import re
from secrets import compare_digest
from urllib.parse import unquote

from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from itsdangerous import BadSignature
from sqlalchemy.ext.asyncio import AsyncSession

from .database import session
from .schemas import AuthSessionOut, TokenLoginInput
from .settings import Settings

router = APIRouter(prefix="/v1/auth", tags=["auth"])
_bearer = HTTPBearer(auto_error=False)
COOKIE = "pushikoo_session"
log = logging.getLogger(__name__)


def issue(request: Request, identity: str, method: str, name: str | None = None) -> AuthSessionOut:
    token = request.app.state.signer.dumps(
        {"sub": identity, "method": method, "name": name or identity}
    )
    # Return a bearer token for API clients; the OIDC callback also sets an HttpOnly cookie.
    return AuthSessionOut(
        token=token, user={"id": identity, "name": name or identity, "method": method}
    )


async def current(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: AsyncSession = Depends(session),
) -> dict:
    settings: Settings = request.app.state.settings
    token = credentials.credentials if credentials is not None else ""
    if token:
        for configured in settings.secret_tokens:
            if compare_digest(token.encode(), configured.get_secret_value().encode()):
                return {
                    "sub": "static-token",
                    "method": "token",
                    "name": "Static token administrator",
                }
    token = token or request.cookies.get(COOKIE, "")
    if token:
        try:
            claims = request.app.state.signer.loads(
                token, max_age=settings.access_token_expire_minutes * 60
            )
            if claims.get("sub") and claims.get("method") in ("token", "oidc"):
                return claims
        except (BadSignature, TypeError):
            pass
    raise HTTPException(
        status_code=401, detail="Not authenticated", headers={"WWW-Authenticate": "Bearer"}
    )


async def protected(request: Request, auth: dict = Depends(current)):
    """FastAPI dependency used by every management route."""
    return auth


@router.get(
    "/session",
    response_model=AuthSessionOut | None,
    description="Returns HTTP 200 with JSON null when unauthenticated.",
)
async def get_session(request: Request, db: AsyncSession = Depends(session)):
    credentials = None
    authorization = request.headers.get("authorization", "")
    if authorization.lower().startswith("bearer "):
        credentials = HTTPAuthorizationCredentials(
            scheme="Bearer", credentials=authorization[7:].strip()
        )
    try:
        claims = await current(request, credentials=credentials, db=db)
    except HTTPException as error:
        if error.status_code == 401:
            return None
        raise
    # Session introspection never exposes the cookie or the configured administrator secret.
    token = ""
    return AuthSessionOut(
        token=token,
        user={
            "id": claims["sub"],
            "name": claims.get("name", claims["sub"]),
            "method": claims["method"],
        },
    )


@router.post("/token", response_model=AuthSessionOut)
async def token_login(payload: TokenLoginInput, request: Request, response: Response):
    settings: Settings = request.app.state.settings
    if not any(
        compare_digest(payload.token.encode(), secret.get_secret_value().encode())
        for secret in settings.secret_tokens
    ):
        raise HTTPException(status_code=401, detail="Invalid token")
    result = issue(request, "static-token", "token", "Static token administrator")
    response.set_cookie(
        COOKIE,
        result.token,
        max_age=settings.access_token_expire_minutes * 60,
        httponly=True,
        secure=settings.base_host.scheme == "https",
        samesite="lax",
        path="/",
    )
    return result


@router.get("/oidc/login", status_code=302, response_class=RedirectResponse, include_in_schema=True)
async def oidc_login(request: Request, redirect: str | None = None):
    settings: Settings = request.app.state.settings
    if not (settings.sso_client_id and settings.sso_client_secret and settings.sso_issuer_url):
        raise HTTPException(status_code=503, detail="OIDC is not configured")
    oauth = OAuth()
    client = oauth.register(
        name="pushikoo",
        client_id=settings.sso_client_id,
        client_secret=settings.sso_client_secret.get_secret_value(),
        server_metadata_url=f"{str(settings.sso_issuer_url).rstrip('/')}/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile"},
    )
    if client is None:
        raise HTTPException(status_code=503, detail="OIDC client unavailable")
    next_path = (
        redirect if redirect and redirect.startswith("/") and not redirect.startswith("//") else "/"
    )
    decoded = unquote(next_path)
    if decoded.startswith("//") or "\\" in decoded or any(ord(c) < 32 for c in decoded):
        next_path = "/"
    request.session["oidc_redirect"] = next_path
    return await client.authorize_redirect(request, f"{settings.origin}/api/v1/auth/oidc/callback")


@router.get(
    "/oidc/callback",
    status_code=303,
    response_class=RedirectResponse,
    response_model=None,
    include_in_schema=True,
)
async def oidc_callback(request: Request, db: AsyncSession = Depends(session)):
    settings: Settings = request.app.state.settings
    if not (settings.sso_client_id and settings.sso_client_secret and settings.sso_issuer_url):
        raise HTTPException(status_code=503, detail="OIDC is not configured")
    oauth = OAuth()
    client = oauth.register(
        name="pushikoo",
        client_id=settings.sso_client_id,
        client_secret=settings.sso_client_secret.get_secret_value(),
        server_metadata_url=f"{str(settings.sso_issuer_url).rstrip('/')}/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile"},
    )
    try:
        token = await client.authorize_access_token(request)
        user = token.get("userinfo") or await client.userinfo(token=token)
    except Exception as exc:
        # The code can come from the callback URL, so accept only the OAuth error-code form.
        code = getattr(exc, "error", None)
        if not isinstance(code, str) or not re.fullmatch(r"[a-z_]{1,64}", code):
            code = "-"
        log.warning("OIDC login failed error=%s", code, exc_info=True)
        raise HTTPException(status_code=401, detail="OIDC authentication failed") from exc
    email, subject = user.get("email"), user.get("sub")
    admins = {entry.strip().casefold() for entry in settings.admin_users}
    if not any(value and str(value).casefold() in admins for value in (email, subject)):
        log.warning("OIDC login rejected: the account is not listed in ADMIN_USERS")
        raise HTTPException(status_code=403, detail="User not authorized")
    result = issue(
        request, str(email or subject), "oidc", str(user.get("name") or email or subject)
    )
    redirect = request.session.pop("oidc_redirect", "/")
    response = RedirectResponse(redirect, status_code=303)
    response.set_cookie(
        COOKIE,
        result.token,
        max_age=settings.access_token_expire_minutes * 60,
        httponly=True,
        secure=settings.base_host.scheme == "https",
        samesite="lax",
        path="/",
    )
    return response


@router.post("/logout", status_code=204, response_model=None)
async def logout(response: Response):
    response.delete_cookie(COOKIE, path="/")
    response.status_code = 204
    return response
