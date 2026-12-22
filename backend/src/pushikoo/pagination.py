"""Shared offset pagination for management queries."""

from sqlalchemy import func, select


async def paginate(db, query, limit, offset, *, scalars=True):
    total = await db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    result = await db.execute(query.limit(limit).offset(offset))
    rows = result.scalars() if scalars else result
    return list(rows), int(total or 0)
