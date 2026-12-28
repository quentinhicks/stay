import os
import sqlite3
import threading
import uuid
from contextlib import contextmanager


DB_PATH = 'tracker.db'


def own_copy():
    return os.environ.get('PT_COPY') == '1'


def get_conn():
    pool = getattr(_scope, 'pool', None)
    if pool is None:
        conn = sqlite3.connect(DB_PATH)
    else:
        conn = pool.pop() if pool else sqlite3.connect(DB_PATH, factory=_LentConn)
        conn.lent = True
    conn.row_factory = sqlite3.Row
    return conn


@contextmanager
def db():
    conn = get_conn()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def read(sql, args=()):
    with db() as conn:
        return [dict(r) for r in conn.execute(sql, args)]


def read_one(sql, args=()):
    with db() as conn:
        row = conn.execute(sql, args).fetchone()
        return dict(row) if row else None


def write(sql, args=()):
    with db() as conn:
        return conn.execute(sql, args).lastrowid


def changed(sql, args=()):
    with db() as conn:
        return conn.execute(sql, args).rowcount > 0


def row_of(table, id):
    return read_one(f'SELECT * FROM {table} WHERE id = ?', (id,))


def insert(table, **fields):
    marks = ', '.join('?' * len(fields))
    return row_of(table, write(f"INSERT INTO {table} ({', '.join(fields)}) VALUES ({marks})", tuple(fields.values())))


def update(table, id, **fields):
    fields = {k: v for k, v in fields.items() if v is not _UNSET}
    if fields:
        write(f"UPDATE {table} SET {', '.join(k + ' = ?' for k in fields)} WHERE id = ?", (*fields.values(), id))
    return row_of(table, id)


class _LentConn(sqlite3.Connection):
    lent = False

    def close(self):
        if not self.lent:
            return
        self.lent = False
        if self.in_transaction:
            self.rollback()
        pool = getattr(_scope, 'pool', None)
        if pool is None:
            super().close()
        else:
            pool.append(self)


@contextmanager
def conn_scope():
    outer = getattr(_scope, 'pool', None)
    if outer is None:
        _scope.pool = []
    try:
        yield
    finally:
        if outer is None:
            pool, _scope.pool = _scope.pool, None
            for conn in pool:
                sqlite3.Connection.close(conn)


_scope = threading.local()


@contextmanager
def read_scope():
    outer = getattr(_scope, 'memo', None)
    if outer is None:
        _scope.memo = {}
    try:
        yield
    finally:
        if outer is None:
            _scope.memo = None


def _memo(key, read):
    memo = getattr(_scope, 'memo', None)
    if memo is None:
        return read()
    if key not in memo:
        memo[key] = read()
    return memo[key]


_UNSET = object()


def _new_uid(kind):
    return f'{kind}-{uuid.uuid4().hex[:12]}'


def _hhmm_to_min(t):
    h, m = t.split(':')
    return int(h) * 60 + int(m)


class Refused(ValueError):
    def __init__(self, words, code=400):
        super().__init__(words)
        self.code = code


class Stale(Exception):
    def __init__(self, body):
        super().__init__('This was changed on another device')
        self.body = body
