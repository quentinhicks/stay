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


class Stale(Exception):
    def __init__(self, body):
        super().__init__('This was changed on another device')
        self.body = body
