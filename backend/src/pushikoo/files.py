import asyncio
import hashlib
import time
from datetime import UTC, datetime, timedelta
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from itsdangerous import BadSignature, URLSafeSerializer
from PIL import Image
from sqlalchemy import delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from .database import session
from .models import File, FileBlob, FileRef, SystemSettings
from .pagination import paginate
from .retention import expire_images
from .schemas import FileOut

public = APIRouter()


def image_info(data):
    try:
        with Image.open(BytesIO(data)) as img:
            if img.width * img.height > 40_000_000:
                raise ValueError
            mime = Image.MIME[img.format]
            img.verify()
        with Image.open(BytesIO(data)) as img:
            img.load()
            return mime, img.width, img.height
    except (OSError, KeyError, ValueError, Image.DecompressionBombError, SyntaxError) as exc:
        raise ValueError("Invalid image") from exc


def write_blob(root, relative, data):
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".part")
    try:
        temp.write_bytes(data)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


async def store(state, call_id, name, mime, data, *, image=False):
    if len(data) > state.settings.max_upload_bytes:
        raise HTTPException(413, "File too large")
    digest = hashlib.sha256(data).hexdigest()
    width = height = None
    try:
        mime, width, height = await asyncio.to_thread(image_info, data)
    except ValueError:
        if image or mime.startswith("image/"):
            raise
        if "/" not in mime or not mime.isascii() or not mime.isprintable():
            mime = "application/octet-stream"
    async with state.sessions.begin() as db:
        # A fresh physical path per generation prevents post-commit unlink racing a re-upload.
        relative = f"files/{digest[:2]}/{digest}-{uuid4().hex}"
        stmt = insert(FileBlob).values(
            sha256=digest,
            mime=mime,
            size=len(data),
            width=width,
            height=height,
            storage_path=relative,
        )
        current = await db.scalar(
            stmt.on_conflict_do_update(
                index_elements=["sha256"], set_={"sha256": digest}
            ).returning(FileBlob.storage_path)
        )
        if current == relative or not await asyncio.to_thread(
            (state.settings.pushikoo_data_dir / current).is_file
        ):
            await asyncio.to_thread(write_blob, state.settings.pushikoo_data_dir, current, data)
        key = uuid4()
        db.add(
            File(
                id=key,
                filename=Path(name.replace("\\", "/")).name or "file",
                blob_sha256=digest,
                call_id=call_id,
            )
        )
    return str(key)


async def attach(db, ids, *, message=None, item=None):
    if not ids:
        return
    keys = {UUID(str(i)) for i in ids}
    rows = list(
        await db.scalars(select(File).where(File.id.in_(keys)).order_by(File.id).with_for_update())
    )
    if len(rows) != len(keys):
        raise ValueError("Missing file")
    for row in rows:
        row.status = "attached"
        row.unreferenced_at = None
        # Keep the union of all node snapshots alive until the item is pruned.
        for owner in ([{"message_id": message}] if message else []) + (
            [{"item_id": item}] if item else []
        ):
            await db.execute(
                insert(FileRef).values(file_id=row.id, **owner).on_conflict_do_nothing()
            )


def signer(state):
    return URLSafeSerializer(
        state.settings.session_secret.get_secret_value(), salt="pushikoo-file-v1"
    )


def signed_url(state, base, key):
    if not base:
        return None
    expires = int(time.time()) + state.settings.signed_url_seconds
    signature = signer(state).dumps([str(key), expires])
    return f"{base.rstrip('/')}/f/{key}?exp={expires}&sig={signature}"


async def describe(state, db, ids, policy):
    if not ids:
        return {}
    result = {}
    for f, b in await db.execute(
        select(File, FileBlob)
        .join(FileBlob)
        .where(File.id.in_([UUID(k) for k in ids]), File.status == "attached")
    ):
        result[str(f.id)] = {
            "mime": b.mime,
            "size": b.size,
            "width": b.width,
            "height": b.height,
            "sha256": b.sha256,
            "internal_url": f"{str(state.settings.internal_url).rstrip('/')}/host/files/{f.id}",
            "public_url": signed_url(state, policy.public_base_url, f.id),
        }
    if result.keys() != ids:
        raise ValueError("Missing input file")
    return result


async def list_records(state, db, status=None, search=None, key=None, limit=None, offset=0):
    base = (await db.get(SystemSettings, 1)).public_base_url
    count = select(func.count(FileRef.id)).where(FileRef.file_id == File.id).scalar_subquery()
    q = select(File, FileBlob, count).join(FileBlob).order_by(File.created_at.desc(), File.id)
    if status:
        q = q.where(File.status == status)
    if search:
        q = q.where(
            File.filename.icontains(search, autoescape=True) | File.blob_sha256.startswith(search)
        )
    if key:
        q = q.where(File.id == key)
    rows = await db.execute(q) if limit is None else None
    if limit is not None:
        rows, total = await paginate(db, q, limit, offset, scalars=False)
    records = [
        FileOut.model_validate(
            {
                **vars(b),
                **vars(f),
                "ref_count": n,
                "preview_url": f"/api/v1/files/{f.id}/content",
                "public_url": signed_url(state, base, f.id)
                if f.status == "attached" and n
                else None,
            }
        )
        for f, b, n in rows
    ]
    return records if limit is None else (records, total)


async def content(state, db, key, *, published=False):
    pair = (
        await db.execute(select(File, FileBlob).join(FileBlob).where(File.id == key))
    ).one_or_none()
    if not pair or (published and pair[0].status != "attached"):
        raise HTTPException(404, "Missing file")
    f, b = pair
    path = state.settings.pushikoo_data_dir / b.storage_path
    if not await asyncio.to_thread(path.is_file):
        raise HTTPException(404, "Missing file")
    inline = b.width and b.mime in (
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "image/avif",
    )
    return FileResponse(
        path,
        filename=f.filename,
        media_type=b.mime,
        content_disposition_type="inline" if inline else "attachment",
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cache-Control": "private, no-store",
        },
    )


@public.get("/f/{id}", response_class=FileResponse)
async def external(
    request: Request, id: UUID, exp: int, sig: str, db: AsyncSession = Depends(session)
):
    try:
        proof = signer(request.app.state).loads(sig)
    except BadSignature:
        proof = None
    if (
        exp <= time.time()
        or proof != [str(id), exp]
        or not (await db.get(SystemSettings, 1)).public_base_url
    ):
        raise HTTPException(403, "Invalid or expired URL")
    return await content(request.app.state, db, id, published=True)


async def cleanup(state, now=None):
    now = now or datetime.now(UTC)
    await expire_images(state, now)
    grace = timedelta(seconds=state.settings.file_grace_seconds)
    async with state.sessions.begin() as db:
        unused = ~exists(select(FileRef.id).where(FileRef.file_id == File.id))
        await db.execute(
            delete(File).where(
                File.status == "pending", File.created_at < now - timedelta(days=1), unused
            )
        )
        detached = (File.status == "attached", unused)
        await db.execute(
            update(File)
            .where(*detached, File.unreferenced_at.is_(None))
            .values(unreferenced_at=now)
        )
        await db.execute(delete(File).where(*detached, File.unreferenced_at < now - grace))
        empty = ~exists(select(File.id).where(File.blob_sha256 == FileBlob.sha256))
        keys = list(
            await db.scalars(select(FileBlob.sha256).where(empty).with_for_update(skip_locked=True))
        )
        # Re-check after obtaining the locks with a fresh READ COMMITTED snapshot.
        paths = list(
            await db.scalars(
                delete(FileBlob)
                .where(FileBlob.sha256.in_(keys), empty)
                .returning(FileBlob.storage_path)
            )
        )
    for relative in paths:
        await asyncio.to_thread(
            (state.settings.pushikoo_data_dir / relative).unlink, missing_ok=True
        )
    return len(paths)
