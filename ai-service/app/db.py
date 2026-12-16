import uuid

import psycopg2
from psycopg2.extras import RealDictCursor

from app.config import settings
from app.errors import ServiceError


def parse_uuid(value, label="Identifier"):
    try:
        return str(uuid.UUID(str(value)))
    except (TypeError, ValueError, AttributeError) as exc:
        raise ServiceError(f"{label} is not valid.", 400) from exc


def _connect():
    if not settings.database_url:
        raise ServiceError("DATABASE_URL is missing in the AI service environment.", 503)
    try:
        return psycopg2.connect(settings.database_url)
    except psycopg2.Error as exc:
        raise ServiceError(f"Could not connect to PostgreSQL: {exc}", 503) from exc


def fetch_all(sql, params=()):
    try:
        with _connect() as connection:
            with connection.cursor(cursor_factory=RealDictCursor) as cursor:
                cursor.execute(sql, params)
                return cursor.fetchall()
    except ServiceError:
        raise
    except psycopg2.Error as exc:
        raise ServiceError(f"Database query failed: {exc}", 503) from exc


def fetch_one(sql, params=()):
    rows = fetch_all(sql, params)
    return rows[0] if rows else None


def execute(sql, params=()):
    try:
        with _connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute(sql, params)
                return cursor.rowcount
    except ServiceError:
        raise
    except psycopg2.Error as exc:
        raise ServiceError(f"Database write failed: {exc}", 503) from exc
