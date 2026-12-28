import json

from .base import get_conn, _memo
from .gates import apply_due_tag_pendings, _SCAN_COLS


def qr_get_commitment(node_id, date):
    conn = get_conn()
    row = conn.execute('SELECT * FROM qr_commitment WHERE node_id = ? AND date = ?',
                       (node_id, date)).fetchone()
    conn.close()
    return dict(row) if row else None


def qr_put_commitment(node_id, date, window, terms, staked_cents, checked_at, price=None):
    ws, we, off = window
    conn = get_conn()
    conn.execute(
        '''INSERT INTO qr_commitment
             (node_id, date, window_start, window_end, offset_days, terms,
              staked_cents, checked_at, price)
           VALUES (?,?,?,?,?,?,?,?,?)
           ON CONFLICT(node_id, date) DO UPDATE SET
             window_start = excluded.window_start, window_end = excluded.window_end,
             offset_days = excluded.offset_days, terms = excluded.terms,
             staked_cents = excluded.staked_cents, checked_at = excluded.checked_at,
             price = excluded.price
           WHERE qr_commitment.sealed_at IS NULL''',
        (node_id, date, ws, we, int(off or 0), terms, staked_cents, checked_at, price))
    conn.commit()
    conn.close()


def qr_seal_commitment(node_id, date, sealed_at, staked_cents):
    conn = get_conn()
    conn.execute(
        '''UPDATE qr_commitment SET sealed_at = ?, staked_cents = ?
           WHERE node_id = ? AND date = ? AND sealed_at IS NULL''',
        (sealed_at, staked_cents, node_id, date))
    conn.commit()
    conn.close()


def qr_drop_commitment(node_id, date):
    conn = get_conn()
    conn.execute('DELETE FROM qr_commitment WHERE node_id = ? AND date = ? '
                 'AND sealed_at IS NULL', (node_id, date))
    conn.commit()
    conn.close()


def qr_sealed_window(node_id, date):
    def read():
        conn = get_conn()
        row = conn.execute(
            '''SELECT window_start, window_end, offset_days FROM qr_commitment
               WHERE node_id = ? AND date = ? AND sealed_at IS NOT NULL''',
            (node_id, date)).fetchone()
        conn.close()
        return (row['window_start'], row['window_end'], row['offset_days'] or 0) if row else None
    return _memo(('qr_sealed', node_id, date), read)


def qr_commitments_between(from_date, to_date):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT node_id, date, window_start, window_end, offset_days,
                  staked_cents, checked_at, sealed_at, price, terms
           FROM qr_commitment WHERE date >= ? AND date <= ?
           ORDER BY date, node_id''', (from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_judgment_exists(node_id, date):
    conn = get_conn()
    row = conn.execute('SELECT 1 FROM qr_charge_log WHERE node_id = ? AND date = ?',
                       (node_id, date)).fetchone()
    conn.close()
    return row is not None


def qr_ensure_charge_columns():
    conn = get_conn()
    for table, col, decl in (('qr_charge_log', 'charge_id', 'TEXT'),
                             ('qr_charge_log', 'window_start', 'TEXT'),
                             ('qr_charge_log', 'window_end', 'TEXT'),
                             ('qr_charge_log', 'offset_days', 'INTEGER'),
                             ('qr_charge_log', 'credit_pct', 'INTEGER'),
                             ('qr_charge_log', 'req_minutes', 'INTEGER'),
                             ('qr_charge_log', 'minutes_logged', 'INTEGER'),
                             ('qr_charge_log', 'bucket_after_minutes', 'INTEGER'),
                             ('qr_node', 'charge_cents', 'INTEGER'),
                             ('qr_node', 'target_minutes', 'INTEGER')):
        try:
            conn.execute(f'SELECT {col} FROM {table} LIMIT 1')
        except Exception:
            conn.execute(f'ALTER TABLE {table} ADD COLUMN {col} {decl}')
            conn.commit()
    conn.close()


def qr_reserve_judgment(node_id, date, failure_reason, charge_status, amount_cents=None,
                        window=None, credit_pct=None, hours=None):
    qr_ensure_charge_columns()
    ws, we, off = window or (None, None, None)
    req, logged, bucket = hours or (None, None, None)
    conn = get_conn()
    cur = conn.execute(
        '''INSERT OR IGNORE INTO qr_charge_log
             (node_id, date, failure_reason, charge_status, amount_cents,
              window_start, window_end, offset_days, credit_pct,
              req_minutes, minutes_logged, bucket_after_minutes)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)''',
        (node_id, date, failure_reason, charge_status, amount_cents, ws, we, off,
         credit_pct, req, logged, bucket))
    conn.commit()
    won = cur.rowcount > 0
    conn.close()
    return won


def qr_last_judged_date(node_id):
    conn = get_conn()
    row = conn.execute(
        'SELECT MAX(date) d FROM qr_charge_log WHERE node_id = ?',
        (node_id,)).fetchone()
    conn.close()
    return row['d'] if row and row['d'] else None


def study_entry_minutes(node_id, ymd):
    qr_ensure_charge_columns()
    conn = get_conn()
    row = conn.execute(
        'SELECT minutes FROM study_entry WHERE node_id = ? AND date = ?',
        (node_id, ymd)).fetchone()
    conn.close()
    return int(row['minutes']) if row else 0


def put_study_entry(node_id, ymd, minutes):
    conn = get_conn()
    conn.execute(
        '''INSERT INTO study_entry (node_id, date, minutes) VALUES (?,?,?)
           ON CONFLICT(node_id, date) DO UPDATE
             SET minutes = excluded.minutes,
                 entered_at = datetime('now','localtime')''',
        (node_id, ymd, int(minutes)))
    conn.commit()
    conn.close()


def qr_bucket_before(node_id, ymd):
    qr_ensure_charge_columns()
    conn = get_conn()
    row = conn.execute(
        '''SELECT bucket_after_minutes b FROM qr_charge_log
           WHERE node_id = ? AND date < ? AND bucket_after_minutes IS NOT NULL
           ORDER BY date DESC LIMIT 1''',
        (node_id, ymd)).fetchone()
    conn.close()
    return int(row['b']) if row else 0


MONEY_STATES = ('charging', 'succeeded', 'unknown')
NEUTRAL_STATES = ('n/a', 'excused', 'unsure')


def ensure_gate_charges(conn=None):
    own = conn is None
    conn = conn or get_conn()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS gate_charge (
            id            INTEGER PRIMARY KEY,
            kind          TEXT NOT NULL,
            gate_id       INTEGER NOT NULL,
            date          TEXT NOT NULL,
            label         TEXT NOT NULL,
            strict        INTEGER NOT NULL DEFAULT 0,
            reason        TEXT NOT NULL,
            evidence      TEXT NOT NULL,
            staked        INTEGER NOT NULL,
            amount_cents  INTEGER NOT NULL,
            price         TEXT NOT NULL,
            state         TEXT NOT NULL,
            opened_at     TEXT NOT NULL,
            until         TEXT NOT NULL,
            dispute       TEXT,
            dispute_photos TEXT NOT NULL DEFAULT '[]',
            disputed_at   TEXT,
            review        TEXT,
            review_reason TEXT,
            review_by     TEXT,
            reviewed_at   TEXT,
            billed_cents  INTEGER,
            sent_at       TEXT,
            charge_id     TEXT,
            closed_at     TEXT,
            noticed       TEXT NOT NULL DEFAULT '',
            UNIQUE(kind, gate_id, date)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS service_gap (
            service TEXT NOT NULL,
            down_at TEXT NOT NULL,
            up_at   TEXT NOT NULL,
            PRIMARY KEY (service, down_at)
        )''')
    for table, col, ddl in (('qr_node', 'strict', 'INTEGER NOT NULL DEFAULT 0'),
                            ('qr_commitment', 'price', 'TEXT'),
                            ('plan_gate', 'price', 'TEXT'),
                            ('qr_charge_log', 'charge_id', 'TEXT')):
        have = {r[1] for r in conn.execute(f'PRAGMA table_info({table})')}
        if have and col not in have:
            conn.execute(f'ALTER TABLE {table} ADD COLUMN {col} {ddl}')
    if not conn.execute("SELECT 1 FROM setting WHERE key = 'gate_rules_2026_12_25'").fetchone():
        conn.execute("UPDATE setting SET value = '' WHERE key = 'gate_charging_armed_at'")
        conn.execute('UPDATE qr_commitment SET staked_cents = NULL WHERE NOT EXISTS '
                     '(SELECT 1 FROM qr_charge_log l WHERE l.node_id = qr_commitment.node_id '
                     'AND l.date = qr_commitment.date)')
        conn.execute('UPDATE plan_gate SET staked_cents = NULL WHERE charge_status IS NULL')
        conn.execute("INSERT INTO setting (key, value) VALUES ('gate_rules_2026_12_25', "
                     "datetime('now','localtime'))")
    conn.commit()
    if own:
        conn.close()


def _gate_charge_row(r):
    return dict(r, evidence=json.loads(r['evidence']), price=json.loads(r['price']),
                dispute_photos=json.loads(r['dispute_photos'])) if r else None


def _gate_charge_mirror(conn, row, state, charge_id=None, cents=None, met=False):
    table, where = (('plan_gate', 'id = ?') if row['kind'] == 'photo'
                    else ('qr_charge_log', 'node_id = ? AND date = ?'))
    keys = (row['gate_id'],) if row['kind'] == 'photo' else (row['gate_id'], row['date'])
    conn.execute(f'UPDATE {table} SET charge_status = ?, charge_id = ?, amount_cents = ?'
                 + (', failure_reason = NULL' if met else '') + f' WHERE {where}',
                 (state, charge_id, cents) + keys)


def gate_charge_open(kind, gate_id, date, label, strict, reason, evidence, staked,
                     amount_cents, price, opened_at, until):
    ''
    conn = get_conn()
    cur = conn.execute(
        '''INSERT OR IGNORE INTO gate_charge
             (kind, gate_id, date, label, strict, reason, evidence, staked, amount_cents,
              price, state, opened_at, until)
           VALUES (?,?,?,?,?,?,?,?,?,?,'held',?,?)''',
        (kind, gate_id, date, label, 1 if strict else 0, reason, json.dumps(evidence),
         1 if staked else 0, amount_cents, json.dumps(price), opened_at, until))
    conn.commit()
    won = cur.rowcount > 0
    conn.close()
    return won


def gate_charge_get(id):
    conn = get_conn()
    row = conn.execute('SELECT * FROM gate_charge WHERE id = ?', (id,)).fetchone()
    conn.close()
    return _gate_charge_row(row)


def gate_charge_for(kind, gate_id, date):
    conn = get_conn()
    row = conn.execute('SELECT * FROM gate_charge WHERE kind = ? AND gate_id = ? AND date = ?',
                       (kind, gate_id, date)).fetchone()
    conn.close()
    return _gate_charge_row(row)


def gate_charges_in(states):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM gate_charge WHERE state IN (%s) ORDER BY id'
                        % ','.join('?' * len(states)), tuple(states)).fetchall()
    conn.close()
    return [_gate_charge_row(r) for r in rows]


def gate_charges_since(opened_at):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM gate_charge WHERE opened_at >= ? ORDER BY id DESC',
                        (opened_at,)).fetchall()
    conn.close()
    return [_gate_charge_row(r) for r in rows]


def gate_charge_dispute(id, why, photos, at, until=None):
    ''
    conn = get_conn()
    state = 'excused' if until is None else 'disputed'
    cur = conn.execute(
        '''UPDATE gate_charge SET state = ?, dispute = ?, dispute_photos = ?, disputed_at = ?,
             until = COALESCE(?, until), closed_at = CASE WHEN ? = 'excused' THEN ? END
           WHERE id = ? AND state = 'held' AND until > ?''',
        (state, why, json.dumps(photos), at, until, state, at, id, at))
    won = cur.rowcount > 0
    if won:
        _gate_charge_mirror(conn, conn.execute('SELECT * FROM gate_charge WHERE id = ?',
                                               (id,)).fetchone(), state)
    conn.commit()
    conn.close()
    return won


def gate_charge_review(id, verdict, reason, by, at):
    conn = get_conn()
    cur = conn.execute("UPDATE gate_charge SET review = ?, review_reason = ?, review_by = ?, "
                       "reviewed_at = ? WHERE id = ? AND state = 'disputed' AND review IS NULL",
                       (verdict, reason, by, at, id))
    conn.commit()
    won = cur.rowcount > 0
    conn.close()
    return won


def gate_charge_extend(id, until):
    conn = get_conn()
    conn.execute("UPDATE gate_charge SET until = MAX(until, ?) WHERE id = ? AND state = 'held'",
                 (until, id))
    conn.commit()
    conn.close()


def gate_charge_close(id, state, at, met=False):
    ''
    conn = get_conn()
    cur = conn.execute("UPDATE gate_charge SET state = ?, closed_at = ? "
                       "WHERE id = ? AND state IN ('held', 'disputed')", (state, at, id))
    won = cur.rowcount > 0
    if won:
        _gate_charge_mirror(conn, conn.execute('SELECT * FROM gate_charge WHERE id = ?',
                                               (id,)).fetchone(), state, met=met)
    conn.commit()
    conn.close()
    return won


def gate_charge_claim(id, cap_cents, billed_cents, at, since):
    ''
    conn = get_conn()
    conn.commit()
    conn.execute('BEGIN IMMEDIATE')
    row = conn.execute("SELECT * FROM gate_charge WHERE id = ? AND state IN ('held', 'disputed')",
                       (id,)).fetchone()
    state = None
    if row:
        fits = _gate_spent(conn, since) + row['amount_cents'] <= cap_cents
        state = 'charging' if fits else 'capped'
        conn.execute('UPDATE gate_charge SET state = ?, billed_cents = ?, sent_at = ?, closed_at = ? '
                     'WHERE id = ?', (state, billed_cents if fits else None, at if fits else None,
                                      None if fits else at, id))
        _gate_charge_mirror(conn, row, state, cents=row['amount_cents'] if fits else None)
    conn.commit()
    conn.close()
    return state


def gate_charge_sent(id, state, charge_id, at):
    conn = get_conn()
    cur = conn.execute("UPDATE gate_charge SET state = ?, charge_id = ?, closed_at = ? "
                       "WHERE id = ? AND state = 'charging'", (state, charge_id, at, id))
    if cur.rowcount:
        row = conn.execute('SELECT * FROM gate_charge WHERE id = ?', (id,)).fetchone()
        _gate_charge_mirror(conn, row, state, charge_id,
                            row['amount_cents'] if state in MONEY_STATES else None)
    conn.commit()
    conn.close()


def gate_charge_noticed(id, token):
    conn = get_conn()
    conn.execute("UPDATE gate_charge SET noticed = noticed || ? || ' ' "
                 "WHERE id = ? AND instr(' ' || noticed, ' ' || ? || ' ') = 0", (token, id, token))
    conn.commit()
    conn.close()


def _gate_spent(conn, since):
    marks = ','.join('?' * len(MONEY_STATES))
    rows = conn.execute(
        f'''SELECT amount_cents c FROM gate_charge WHERE sent_at > ? AND state IN ({marks})
           UNION ALL
           SELECT l.amount_cents FROM qr_charge_log l
           WHERE l.created_at > ? AND l.charge_status IN ({marks}) AND NOT EXISTS
             (SELECT 1 FROM gate_charge g WHERE g.kind = 'gate' AND g.gate_id = l.node_id AND g.date = l.date)
           UNION ALL
           SELECT p.amount_cents FROM plan_gate p
           WHERE p.judged_at > ? AND p.charge_status IN ({marks}) AND NOT EXISTS
             (SELECT 1 FROM gate_charge g WHERE g.kind = 'photo' AND g.gate_id = p.id)''',
        (since.replace(' ', 'T'),) + MONEY_STATES + (since.replace('T', ' '),) + MONEY_STATES
        + (since.replace('T', ' '),) + MONEY_STATES).fetchall()
    return sum(int(r['c'] or 0) for r in rows)


def gate_spent_cents(since):
    conn = get_conn()
    n = _gate_spent(conn, since)
    conn.close()
    return n


def service_gap_add(service, down_at, up_at):
    conn = get_conn()
    conn.execute('INSERT OR IGNORE INTO service_gap (service, down_at, up_at) VALUES (?,?,?)',
                 (service, down_at, up_at))
    conn.commit()
    conn.close()


def service_gaps(service, from_at, to_at):
    conn = get_conn()
    rows = conn.execute('SELECT down_at, up_at FROM service_gap WHERE service = ? '
                        'AND down_at < ? AND up_at > ?', (service, to_at, from_at)).fetchall()
    conn.close()
    return [(r['down_at'], r['up_at']) for r in rows]


def gate_miss_streak():
    conn = get_conn()
    since = conn.execute("SELECT value FROM setting WHERE key = 'gate_streak_since'").fetchone()
    if not since:
        conn.close()
        return 0
    rows = conn.execute(
        '''SELECT created_at AS at, 0 AS src, id, failure_reason FROM qr_charge_log
           WHERE created_at >= ? AND charge_status NOT IN ('n/a', 'excused', 'unsure', 'held', 'disputed')
           UNION ALL
           SELECT judged_at, 1, id, failure_reason FROM plan_gate
           WHERE judged_at >= ? AND charge_status NOT IN ('n/a', 'excused', 'unsure', 'held', 'disputed')
           ORDER BY at DESC, src DESC, id DESC''',
        (since[0], since[0])).fetchall()
    conn.close()
    n = 0
    for r in rows:
        if r['failure_reason'] is None:
            break
        n += 1
    return n


def qr_charge_rows_between(from_date, to_date):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT node_id, date, failure_reason, charge_status, amount_cents, charge_id,
                  credit_pct
           FROM qr_charge_log WHERE date >= ? AND date <= ?
             AND failure_reason IS NOT NULL AND charge_status NOT IN ('excused', 'unsure')
           ORDER BY date DESC, node_id''',
        (from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_ledger_between(from_date, to_date):
    qr_ensure_charge_columns()
    conn = get_conn()
    rows = conn.execute(
        '''SELECT * FROM qr_charge_log WHERE date >= ? AND date <= ?
           ORDER BY date DESC, node_id''',
        (from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_judged_rows_for_node(node_id, from_date, to_date):
    qr_ensure_charge_columns()
    conn = get_conn()
    rows = conn.execute(
        """SELECT date, failure_reason, charge_status, amount_cents, credit_pct
           FROM qr_charge_log
           WHERE node_id = ? AND date >= ? AND date <= ?
           ORDER BY date""",
        (node_id, from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_get_charge_log(limit=200):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT c.*, n.label FROM qr_charge_log c
           JOIN qr_node n ON n.id = c.node_id
           WHERE c.failure_reason IS NOT NULL
           ORDER BY c.date DESC, c.id DESC LIMIT ?''', (limit,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_charges_between(from_date, to_date):
    conn = get_conn()
    rows = conn.execute(
        '''SELECT node_id, date FROM qr_charge_log
           WHERE date >= ? AND date <= ? AND failure_reason IS NOT NULL
             AND charge_status NOT IN ('excused', 'unsure')''',
        (from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_judgments_between(from_date, to_date):
    qr_ensure_charge_columns()
    conn = get_conn()
    rows = conn.execute(
        '''SELECT node_id, date, failure_reason, charge_status, credit_pct
           FROM qr_charge_log WHERE date >= ? AND date <= ?''',
        (from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_overrides_between(from_date, to_date):
    conn = get_conn()
    rows = conn.execute(
        'SELECT * FROM qr_override WHERE date >= ? AND date <= ?',
        (from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def qr_scans_between(from_iso, to_iso):
    conn = get_conn()
    apply_due_tag_pendings(conn)
    rows = conn.execute(
        'SELECT ' + _SCAN_COLS + '''
           WHERE s.scanned_at >= ? AND s.scanned_at <= ?''', (from_iso, to_iso)).fetchall()
    conn.close()
    return [dict(r) for r in rows]
