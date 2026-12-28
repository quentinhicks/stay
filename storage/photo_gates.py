import json

from .base import get_conn


def plan_gates_on(ymd):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM plan_gate WHERE date = ? ORDER BY start_min',
                        (ymd,)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def plan_gates_between(from_date, to_date):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM plan_gate WHERE date >= ? AND date <= ? '
                        'ORDER BY date, start_min', (from_date, to_date)).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def plan_gates_open():
    conn = get_conn()
    rows = conn.execute('SELECT * FROM plan_gate WHERE charge_status IS NULL '
                        'ORDER BY date, start_min').fetchall()
    conn.close()
    return [dict(r) for r in rows]


def plan_gate_get(id):
    conn = get_conn()
    row = conn.execute('SELECT * FROM plan_gate WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row) if row else None


def plan_gate_put(ymd, start, end, title, task, staked_cents, checked_at, strict=False, price=None):
    conn = get_conn()
    conn.execute(
        '''INSERT INTO plan_gate (date, start_min, end_min, title, task, staked_cents, checked_at, strict, price)
           VALUES (?,?,?,?,?,?,?,?,?)
           ON CONFLICT(date, start_min, end_min) DO UPDATE SET
             title = excluded.title, task = excluded.task, strict = excluded.strict,
             staked_cents = excluded.staked_cents, checked_at = excluded.checked_at,
             price = excluded.price
           WHERE plan_gate.sealed_at IS NULL AND plan_gate.charge_status IS NULL''',
        (ymd, start, end, title, task, staked_cents, checked_at, 1 if strict else 0, price))
    conn.commit()
    conn.close()


def plan_gate_seal(id, sealed_at, staked_cents):
    conn = get_conn()
    conn.execute('UPDATE plan_gate SET sealed_at = ?, staked_cents = ? '
                 'WHERE id = ? AND sealed_at IS NULL AND charge_status IS NULL',
                 (sealed_at, staked_cents, id))
    conn.commit()
    conn.close()


def plan_gate_drop(id):
    conn = get_conn()
    conn.execute('DELETE FROM plan_gate WHERE id = ? AND sealed_at IS NULL '
                 'AND charge_status IS NULL', (id,))
    conn.commit()
    conn.close()


def plan_gate_proofs(gate_id):
    conn = get_conn()
    rows = conn.execute('SELECT * FROM plan_gate_proof WHERE gate_id = ? ORDER BY id',
                        (gate_id,)).fetchall()
    conn.close()
    return [dict(r, photos=json.loads(r['photos'])) for r in rows]


def plan_gate_proof_get(id):
    conn = get_conn()
    row = conn.execute('SELECT * FROM plan_gate_proof WHERE id = ?', (id,)).fetchone()
    conn.close()
    return dict(row, photos=json.loads(row['photos'])) if row else None


def plan_gate_add_proof(gate_id, kind, photos, comment):
    conn = get_conn()
    cur = conn.execute('INSERT INTO plan_gate_proof (gate_id, kind, photos, comment) '
                       'VALUES (?,?,?,?)', (gate_id, kind, json.dumps(photos), comment or ''))
    conn.commit()
    id = cur.lastrowid
    conn.close()
    return id


def plan_gate_verdict(proof_id, verdict, reason):
    conn = get_conn()
    cur = conn.execute("UPDATE plan_gate_proof SET verdict = ?, reason = ?, "
                       "judged_at = datetime('now','localtime') "
                       'WHERE id = ? AND verdict IS NULL', (verdict, reason, proof_id))
    conn.commit()
    won = cur.rowcount > 0
    conn.close()
    return won


def plan_gate_reserve(id, failure_reason, charge_status, amount_cents):
    conn = get_conn()
    cur = conn.execute("UPDATE plan_gate SET failure_reason = ?, charge_status = ?, "
                       "amount_cents = ?, judged_at = datetime('now','localtime') "
                       'WHERE id = ? AND charge_status IS NULL',
                       (failure_reason, charge_status, amount_cents, id))
    conn.commit()
    won = cur.rowcount > 0
    conn.close()
    return won


def plan_gate_notified(id, key):
    conn = get_conn()
    conn.execute('UPDATE plan_gate SET notified = ? WHERE id = ?', (key, id))
    conn.commit()
    conn.close()


def plan_gate_noticed(id, token):
    conn = get_conn()
    conn.execute("UPDATE plan_gate SET noticed = noticed || ? || ' ' "
                 "WHERE id = ? AND instr(' ' || noticed, ' ' || ? || ' ') = 0", (token, id, token))
    conn.commit()
    conn.close()
