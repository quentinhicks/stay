from .base import get_conn
from .recurring import _seed_tax_project
from .journal import _migrate_journal_metrics, _migrate_journal_prompts
from .social import _seed_social_actions, _seed_social_axes
from .gates import _adopt_gate_schedules
from .gate_ledger import ensure_gate_charges
from .migrations import (_add_filing_columns, _dissolve_domain_generals, _flatten_subareas,
                         _horizon_docs_to_markdown, _lists_to_files, _migrate_easing_pendings,
                         _migrate_project_to_area, _migrate_time_presets, _migrate_utc_stamps,
                         _ref_items_to_todos, _repair_time_preset_conversion, _retire_operating_experiments,
                         _routines_to_lists, _split_qr_tags)


def init_db():
    conn = get_conn()
    _migrate_project_to_area(conn)
    conn.executescript('''
        CREATE TABLE IF NOT EXISTS domain (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            is_default INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS area (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            type TEXT NOT NULL DEFAULT 'standard',
            is_default INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS recurring_block (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            label TEXT NOT NULL,
            color TEXT NOT NULL,
            day_of_week INTEGER NOT NULL,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            area_id INTEGER REFERENCES area(id),
            location_id INTEGER REFERENCES location(id)
        );

        CREATE TABLE IF NOT EXISTS block_override (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            block_id INTEGER NOT NULL REFERENCES recurring_block(id),
            date TEXT NOT NULL,
            cancelled INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS location (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            radius_m INTEGER NOT NULL DEFAULT 150
        );

        CREATE TABLE IF NOT EXISTS daily_todo (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            planning_started_at TEXT,
            planning_finished_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            updated_at TEXT
        );

        CREATE TABLE IF NOT EXISTS todo_sync (
            date TEXT PRIMARY KEY
        );

        CREATE TABLE IF NOT EXISTS setting (
            key TEXT PRIMARY KEY,
            value TEXT
        );

        CREATE TABLE IF NOT EXISTS qr_todo_push (
            node_id INTEGER NOT NULL,
            date TEXT NOT NULL,
            PRIMARY KEY (node_id, date)
        );

        CREATE TABLE IF NOT EXISTS inbox_item (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            content TEXT NOT NULL,
            captured_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            status TEXT,
            area_id INTEGER REFERENCES area(id),
            defer_until TEXT
        );

        CREATE TABLE IF NOT EXISTS review (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            date TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS gcal_event (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uid TEXT NOT NULL,
            summary TEXT NOT NULL,
            start TEXT NOT NULL,
            end TEXT NOT NULL,
            allday INTEGER NOT NULL DEFAULT 0
        );

        -- WHAT THIS ROW USED TO SAY, AND UNTIL WHEN (2026-08-24, the author:
        -- "it changed the routine window settings in the past").
        --
        -- A standing rule resolved FOR A DATE was resolved against the rule as
        -- it is NOW, so changing a routine's window this morning changed what
        -- last Tuesday says it was due at. The day you already lived was
        -- rewritten under you. Gates survive that by a different mechanism — a
        -- judged day is frozen with the window it was judged against — but
        -- that only covers days money ran on, and nothing covered routines.
        --
        -- easing_pending is the FUTURE half of the same question (a change
        -- that has not landed yet, applied on read from its effective_date).
        -- This is the PAST half: the value that was in force BEFORE that date.
        -- `row_as_of` is the one function that layers both, so a caller keeps
        -- asking one question — what did this row say on that day.
        CREATE TABLE IF NOT EXISTS row_revision (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            kind           TEXT NOT NULL,
            row_id         INTEGER NOT NULL,
            field          TEXT NOT NULL,
            old_value      TEXT,
            effective_date TEXT NOT NULL,
            recorded_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE INDEX IF NOT EXISTS idx_row_revision_row
            ON row_revision (kind, row_id, effective_date);

        CREATE TABLE IF NOT EXISTS gcal_recurring_seen (
            uid TEXT PRIMARY KEY
        );

        -- A LOCAL NUDGE to a fetched event's time (2026-08-24, the author asked
        -- to be able to move events). gcal stays a read-only mirror: the row
        -- in gcal_event keeps GOOGLE'S time, and this says where the day
        -- actually put it, applied on read by get_gcal_events.
        --
        -- Keyed by (uid, the ORIGINAL start), the same per-occurrence key the
        -- timeline's dismissals use — so it survives replace_source_events
        -- (which deletes and re-inserts the mirror on every refresh), it moves
        -- ONE occurrence of a recurring event rather than the series, and if
        -- GOOGLE later moves that occurrence the key stops matching and the
        -- feed's new time simply wins. That last part is deliberate: the
        -- calendar changed under you, and a nudge you made against the old
        -- time is not a claim about the new one.
        CREATE TABLE IF NOT EXISTS gcal_move (
            uid TEXT NOT NULL,
            start TEXT NOT NULL,
            new_start TEXT NOT NULL,
            new_end TEXT NOT NULL,
            moved_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            PRIMARY KEY (uid, start)
        );

        CREATE TABLE IF NOT EXISTS calendar_source (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            url TEXT NOT NULL,
            color TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            last_fetched_at TEXT
        );

        CREATE TABLE IF NOT EXISTS deadline (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            course TEXT NOT NULL,
            name TEXT NOT NULL,
            due_date TEXT NOT NULL,
            due_time TEXT NOT NULL DEFAULT '',
            done INTEGER NOT NULL DEFAULT 0,
            UNIQUE(course, name, due_date)
        );

        CREATE TABLE IF NOT EXISTS review_annotation (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_hash TEXT NOT NULL,
            line_index INTEGER NOT NULL,
            annotation TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS sheets_item_seed (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sheets_key TEXT NOT NULL UNIQUE,
            item_id INTEGER,
            tab TEXT NOT NULL DEFAULT '',
            row_number INTEGER,
            done_col INTEGER,
            title_col INTEGER,
            title TEXT NOT NULL DEFAULT '',
            written_back INTEGER NOT NULL DEFAULT 0,
            seeded_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS yearly_review (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            year             INTEGER NOT NULL UNIQUE,
            annual_theme     TEXT,
            major_goals      TEXT,
            paper_notes_path TEXT,
            created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS quarterly_review (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            quarter          TEXT NOT NULL UNIQUE,
            theme            TEXT,
            focuses          TEXT,
            hamming_insight  TEXT NOT NULL,
            paper_notes_path TEXT,
            created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS life_area_rating (
            id                  INTEGER PRIMARY KEY AUTOINCREMENT,
            quarterly_review_id INTEGER REFERENCES quarterly_review(id),
            yearly_review_id    INTEGER REFERENCES yearly_review(id),
            life_area           TEXT NOT NULL CHECK(life_area IN (
                                    'values_purpose','contribution_impact','location_tangibles',
                                    'money_finances','career_work','health_fitness',
                                    'education_skills','social_relationships',
                                    'emotions_wellbeing','character_identity',
                                    'productivity_organization','adventure_creativity'
                                )),
            rating              INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 7),
            is_bottom_3         INTEGER NOT NULL DEFAULT 0,
            notes               TEXT,
            created_at          TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS weekly_review (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            week_start_date  TEXT NOT NULL UNIQUE,
            learning_capture TEXT NOT NULL,
            next_focuses     TEXT,
            inbox_cleared_at TEXT,
            created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS monthly_review (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            month        TEXT NOT NULL UNIQUE,
            synthesis    TEXT NOT NULL,
            next_focuses TEXT,
            created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS monthly_project_status (
            id                INTEGER PRIMARY KEY AUTOINCREMENT,
            monthly_review_id INTEGER NOT NULL REFERENCES monthly_review(id),
            area_id        INTEGER NOT NULL REFERENCES area(id),
            status            TEXT NOT NULL CHECK(status IN ('on_track','stalled','completed')),
            notes             TEXT,
            created_at        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS daily_review (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            date           TEXT NOT NULL UNIQUE,
            pdsa_study     TEXT NOT NULL DEFAULT '',
            synthesis      TEXT NOT NULL DEFAULT '',
            tomorrow_focus TEXT NOT NULL DEFAULT '',
            created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS observation (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            kind        TEXT NOT NULL CHECK(kind IN ('interruption','switch','note')),
            block_id    INTEGER REFERENCES recurring_block(id),
            note        TEXT NOT NULL DEFAULT '',
            captured_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        CREATE TABLE IF NOT EXISTS block_feedback (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            block_id INTEGER NOT NULL REFERENCES recurring_block(id),
            date     TEXT NOT NULL,
            positive INTEGER NOT NULL DEFAULT 1,
            UNIQUE(block_id, date)
        );

        -- Right-click timeline dismissals (view-only, persisted across restarts):
        -- type block/qr keyed `id:date`, event keyed `uid|start`.
        CREATE TABLE IF NOT EXISTS timeline_dismissal (
            type       TEXT NOT NULL,
            key        TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            PRIMARY KEY (type, key)
        );

        CREATE TABLE IF NOT EXISTS recurring_task (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            name        TEXT NOT NULL,
            area_id  INTEGER NOT NULL REFERENCES area(id),
            kind        TEXT NOT NULL CHECK(kind IN ('weekly','monthly_nth','monthly_date','every_n_days')),
            days_of_week TEXT,
            nth         INTEGER,
            weekday     INTEGER,
            interval    INTEGER NOT NULL DEFAULT 1,
            anchor_date TEXT NOT NULL,
            last_seeded TEXT,
            active      INTEGER NOT NULL DEFAULT 1,
            created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );


        -- Nightly journal (filled on the sleep-QR phone form, mirrored here).
        -- bottleneck/active_experiment are written the night BEFORE (for this
        -- date); rating/habit_mark the night OF. All nullable — blanks are legal.
        CREATE TABLE IF NOT EXISTS journal_day (
            date              TEXT PRIMARY KEY,
            bottleneck        TEXT NOT NULL DEFAULT '',
            active_experiment TEXT NOT NULL DEFAULT '',
            rating            INTEGER CHECK(rating IS NULL OR rating BETWEEN 1 AND 7),
            habit_mark        TEXT CHECK(habit_mark IS NULL OR habit_mark IN ('ehh','good','great')),
            updated_at        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        -- One habit per week, set when the weekly review is filed; runs from
        -- week_start_date until the next weekly review. Rated daily via
        -- journal_day.habit_mark.
        CREATE TABLE IF NOT EXISTS habit_week (
            week_start_date TEXT PRIMARY KEY,
            habit           TEXT NOT NULL,
            created_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );

        -- Social gamification: editable point catalog + one row per logged
        -- interaction. points = max(1, value*effort), x1.5 if structural.
        -- Kept separate from the CRM person/interaction tables on purpose.
        CREATE TABLE IF NOT EXISTS social_action (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            label        TEXT NOT NULL UNIQUE,
            category     TEXT NOT NULL,
            value        INTEGER NOT NULL,
            effort       INTEGER NOT NULL,
            structural   INTEGER NOT NULL DEFAULT 0,
            initiation   INTEGER NOT NULL DEFAULT 0,
            once_per_day INTEGER NOT NULL DEFAULT 0,
            points       INTEGER NOT NULL,
            active       INTEGER NOT NULL DEFAULT 1,
            sort_order   INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS social_log (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            action_id  INTEGER NOT NULL REFERENCES social_action(id),
            date       TEXT NOT NULL,
            points     INTEGER NOT NULL,
            person_id  INTEGER,
            note       TEXT NOT NULL DEFAULT '',
            source     TEXT NOT NULL DEFAULT 'desktop',
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
    ''')
    conn.execute(
        "INSERT OR IGNORE INTO yearly_review (year, annual_theme, major_goals, created_at) VALUES (2026, NULL, NULL, '2026-01-01 20:00:00')"
    )
    conn.commit()
    try:
        conn.execute('SELECT once_per_day FROM social_action LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE social_action ADD COLUMN once_per_day INTEGER NOT NULL DEFAULT 0')
        conn.commit()
    _seed_social_actions(conn)
    conn.execute("INSERT OR IGNORE INTO setting (key, value) VALUES ('social_floor', '40')")
    conn.execute("INSERT OR IGNORE INTO setting (key, value) "
                 "VALUES ('gate_streak_since', datetime('now','localtime'))")
    conn.commit()
    try:
        conn.execute('SELECT type FROM area LIMIT 1')
    except Exception:
        conn.execute("ALTER TABLE project ADD COLUMN type TEXT NOT NULL DEFAULT 'standard'")
        conn.commit()
    try:
        conn.execute('SELECT is_default FROM area LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE project ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0')
        conn.commit()
    conn.execute('DROP TABLE IF EXISTS sheets_inbox_item')
    conn.commit()
    try:
        conn.execute('SELECT domain_id FROM area LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE area ADD COLUMN domain_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT qr_node_id FROM area LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE area ADD COLUMN qr_node_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT updated_at FROM daily_todo LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE daily_todo ADD COLUMN updated_at TEXT')
        conn.commit()
    try:
        conn.execute('SELECT start_time FROM block_override LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE block_override ADD COLUMN start_time TEXT')
        conn.execute('ALTER TABLE block_override ADD COLUMN end_time TEXT')
        conn.commit()
    conn.execute('DELETE FROM daily_todo WHERE id NOT IN (SELECT MIN(id) FROM daily_todo GROUP BY date)')
    conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_todo_date ON daily_todo (date)')
    conn.commit()
    try:
        conn.execute('SELECT source_id FROM gcal_event LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE gcal_event ADD COLUMN source_id INTEGER')
        conn.execute('DELETE FROM gcal_event')
        conn.execute('DELETE FROM gcal_recurring_seen')
        conn.commit()
    try:
        conn.execute('SELECT location FROM gcal_event LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE gcal_event ADD COLUMN location TEXT')
        conn.execute('ALTER TABLE gcal_event ADD COLUMN description TEXT')
        conn.commit()
    conn.execute('DROP INDEX IF EXISTS idx_gcal_event_uid_start')
    conn.execute('''CREATE UNIQUE INDEX IF NOT EXISTS idx_gcal_event_source_uid_start
        ON gcal_event (source_id, uid, start)''')
    conn.commit()
    try:
        conn.execute('SELECT recurring_task_id FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN recurring_task_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT location_id FROM recurring_block LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE recurring_block ADD COLUMN location_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT description FROM recurring_block LIMIT 1')
    except Exception:
        conn.execute("ALTER TABLE recurring_block ADD COLUMN description TEXT NOT NULL DEFAULT ''")
        conn.commit()
    try:
        conn.execute('SELECT priority FROM recurring_block LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE recurring_block ADD COLUMN priority INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT now_block FROM observation LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE observation ADD COLUMN now_block TEXT')
        conn.commit()
    conn.commit()
    try:
        conn.execute('SELECT kind FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute("ALTER TABLE inbox_item ADD COLUMN kind TEXT NOT NULL DEFAULT 'item'")
        conn.commit()
    try:
        conn.execute('SELECT project_id FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN project_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT pushed FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN pushed INTEGER NOT NULL DEFAULT 0')
        conn.commit()
    try:
        conn.execute('SELECT tags FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute("ALTER TABLE inbox_item ADD COLUMN tags TEXT NOT NULL DEFAULT ''")
        conn.commit()
    try:
        conn.execute('SELECT notes FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute("ALTER TABLE inbox_item ADD COLUMN notes TEXT NOT NULL DEFAULT ''")
        conn.commit()
    try:
        conn.execute('SELECT started_at FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN started_at TEXT')
        conn.commit()
    try:
        conn.execute('SELECT on_projects FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN on_projects INTEGER NOT NULL DEFAULT 0')
        conn.commit()
    try:
        conn.execute('SELECT entered_at FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN entered_at TEXT')
        conn.commit()
    try:
        conn.execute('SELECT position FROM area LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE area ADD COLUMN position INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT parent_id FROM area LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE area ADD COLUMN parent_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT sent_from FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN sent_from TEXT')
        conn.commit()
    try:
        conn.execute('SELECT list_id FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN list_id INTEGER REFERENCES ref_list(id)')
        conn.commit()
    try:
        conn.execute('SELECT capture_key FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN capture_key TEXT')
        conn.commit()
    conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_inbox_capture_key '
                 'ON inbox_item(capture_key) WHERE capture_key IS NOT NULL')
    try:
        conn.execute('SELECT from_item_id FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN from_item_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT waiting_on FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN waiting_on TEXT')
        conn.execute('ALTER TABLE inbox_item ADD COLUMN chase_on TEXT')
        conn.commit()
    try:
        conn.execute('SELECT deadline FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN deadline TEXT')
        conn.commit()
    try:
        conn.execute('SELECT after_id FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN after_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT project_id FROM recurring_task LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE recurring_task ADD COLUMN project_id INTEGER')
        conn.commit()
    for col, decl in (('spawn', "TEXT NOT NULL DEFAULT 'item'"),
                      ('deadline_md', 'TEXT'),
                      ('notes', 'TEXT')):
        try:
            conn.execute('SELECT %s FROM recurring_task LIMIT 1' % col)
        except Exception:
            conn.execute('ALTER TABLE recurring_task ADD COLUMN %s %s' % (col, decl))
            conn.commit()
    try:
        conn.execute('SELECT occasion_id FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN occasion_id INTEGER')
        conn.commit()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS gtd_review (
            week_start_date TEXT PRIMARY KEY,
            steps           TEXT NOT NULL DEFAULT '{}',
            note            TEXT NOT NULL DEFAULT '',
            started_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            completed_at    TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS engage_placement (
            date    TEXT NOT NULL,
            item_id INTEGER NOT NULL,
            minute  REAL NOT NULL,
            PRIMARY KEY (date, item_id)
        )''')
    try:
        conn.execute('SELECT anchor FROM engage_placement LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE engage_placement ADD COLUMN anchor TEXT')
        conn.commit()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS occasion (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT NOT NULL,
            match_text TEXT NOT NULL,
            active     INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS occasion_mint (
            date        TEXT NOT NULL,
            template_id INTEGER NOT NULL,
            item_id     INTEGER,
            PRIMARY KEY (date, template_id)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS routine_item (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            area_id   INTEGER NOT NULL,
            content   TEXT NOT NULL,
            position  INTEGER NOT NULL DEFAULT 0,
            done_date TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS ref_list (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT NOT NULL,
            position   INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS flow (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            name           TEXT NOT NULL,
            position       INTEGER NOT NULL DEFAULT 0,
            qr_node_id     INTEGER,
            offset_min     INTEGER,
            before_node_id INTEGER
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS flow_step (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            flow_id     INTEGER NOT NULL REFERENCES flow(id),
            position    INTEGER NOT NULL DEFAULT 0,
            kind        TEXT NOT NULL DEFAULT 'text',
            content     TEXT NOT NULL DEFAULT '',
            requirement TEXT NOT NULL DEFAULT 'hard'
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS flow_run (
            flow_id      INTEGER NOT NULL,
            date         TEXT NOT NULL,
            steps        TEXT NOT NULL DEFAULT '{}',
            completed_at TEXT,
            PRIMARY KEY (flow_id, date)
        )''')
    for table in ('domain', 'location'):
        try:
            conn.execute(f'SELECT active FROM {table} LIMIT 1')
        except Exception:
            conn.execute(f'ALTER TABLE {table} ADD COLUMN active INTEGER NOT NULL DEFAULT 1')
            conn.commit()
    try:
        conn.execute('SELECT color FROM domain LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE domain ADD COLUMN color TEXT')
        conn.commit()
    try:
        conn.execute('SELECT days_of_week FROM flow_step LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE flow_step ADD COLUMN days_of_week TEXT')
        conn.commit()
    for table in ('recurring_task', 'flow_step'):
        try:
            conn.execute(f'SELECT rrule FROM {table} LIMIT 1')
        except Exception:
            conn.execute(f'ALTER TABLE {table} ADD COLUMN rrule TEXT')
            conn.commit()
    try:
        conn.execute('SELECT dtstart FROM flow_step LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE flow_step ADD COLUMN dtstart TEXT')
        conn.commit()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS time_preset (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            name       TEXT NOT NULL,
            rrule      TEXT,
            start_time TEXT,
            end_time   TEXT,
            dtstart    TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS tag_time (
            tag        TEXT PRIMARY KEY,
            source_uid TEXT NOT NULL REFERENCES schedule_source(uid)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS tag_device (
            tag    TEXT PRIMARY KEY,
            device TEXT NOT NULL
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS metric (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            name      TEXT NOT NULL,
            kind      TEXT NOT NULL DEFAULT 'scale',
            prompt    TEXT NOT NULL DEFAULT '',
            scale_min INTEGER NOT NULL DEFAULT 1,
            scale_max INTEGER NOT NULL DEFAULT 7,
            unit      TEXT NOT NULL DEFAULT '',
            active    INTEGER NOT NULL DEFAULT 1,
            position  INTEGER NOT NULL DEFAULT 0,
            -- WHICH DAYS this question is asked on, in the app's one weekday
            -- grammar ('0'=Mon … '6'=Sun; NULL = every day, see step_due_on).
            -- A SECOND filter under the step's own days, not a copy of them:
            -- the step decides whether the routine asks anything today, this
            -- decides whether THIS question is one of the things it asks.
            days_of_week TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS metric_step (
            metric_id INTEGER NOT NULL REFERENCES metric(id),
            step_id   INTEGER NOT NULL REFERENCES flow_step(id),
            PRIMARY KEY (metric_id, step_id)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS metric_entry (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            date       TEXT NOT NULL,
            metric_id  INTEGER NOT NULL REFERENCES metric(id),
            step_id    INTEGER NOT NULL,
            value_num  REAL,
            value_text TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            UNIQUE (date, metric_id, step_id)
        )''')
    try:
        conn.execute('SELECT days_of_week FROM metric LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE metric ADD COLUMN days_of_week TEXT')
        conn.commit()
    try:
        conn.execute('SELECT options FROM metric LIMIT 1')
    except Exception:
        conn.execute("ALTER TABLE metric ADD COLUMN options TEXT NOT NULL DEFAULT ''")
        conn.commit()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS tag_daily (
            tag TEXT PRIMARY KEY
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS tag_day (
            tag     TEXT NOT NULL,
            date    TEXT NOT NULL,
            applies INTEGER NOT NULL,
            PRIMARY KEY (tag, date)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS tag_location (
            tag         TEXT PRIMARY KEY,
            location_id INTEGER NOT NULL REFERENCES location(id)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS ref_item (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            list_id    INTEGER NOT NULL REFERENCES ref_list(id),
            content    TEXT NOT NULL,
            done       INTEGER NOT NULL DEFAULT 0,
            position   INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS social_axis_level (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            axis     TEXT NOT NULL,
            label    TEXT NOT NULL,
            position INTEGER NOT NULL DEFAULT 0,
            rating   INTEGER,
            UNIQUE (axis, label)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS social_rep (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            date       TEXT NOT NULL,
            family     TEXT NOT NULL,
            levels     TEXT NOT NULL DEFAULT '{}',
            price      INTEGER NOT NULL,
            planned    INTEGER NOT NULL DEFAULT 0,
            person     TEXT NOT NULL DEFAULT '',
            pre_rating INTEGER,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS social_spec (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            date       TEXT NOT NULL,
            family     TEXT NOT NULL,
            levels     TEXT NOT NULL DEFAULT '{}',
            person     TEXT NOT NULL DEFAULT '',
            opener     TEXT NOT NULL DEFAULT '',
            price      INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    try:
        conn.execute('SELECT id FROM social_spec LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE social_spec RENAME TO social_spec_v1')
        conn.execute('''
            CREATE TABLE social_spec (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                date       TEXT NOT NULL,
                family     TEXT NOT NULL,
                levels     TEXT NOT NULL DEFAULT '{}',
                person     TEXT NOT NULL DEFAULT '',
                opener     TEXT NOT NULL DEFAULT '',
                price      INTEGER NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
            )''')
        conn.execute('''INSERT INTO social_spec
                        (date, family, levels, person, opener, price, created_at)
                        SELECT date, family, levels, person, opener, price, created_at
                        FROM social_spec_v1''')
        conn.execute('DROP TABLE social_spec_v1')
        conn.commit()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_node (
            id                     INTEGER PRIMARY KEY,
            label                  TEXT NOT NULL,
            token                  TEXT UNIQUE NOT NULL,
            window_start           TEXT NOT NULL,
            window_end             TEXT NOT NULL,
            window_end_offset_days INTEGER DEFAULT 0,
            geofence_lat           REAL,
            geofence_lng           REAL,
            geofence_radius_m      INTEGER,
            active                 INTEGER DEFAULT 1,
            days_of_week           TEXT NOT NULL DEFAULT '0123456',
            weekly_windows         TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_scan (
            id            INTEGER PRIMARY KEY,
            node_id       INTEGER NOT NULL REFERENCES qr_node(id),
            scanned_at    TEXT NOT NULL,
            lat           REAL,
            lng           REAL,
            geofence_pass INTEGER,
            accuracy_m    REAL
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS nfc_tag (
            id           INTEGER PRIMARY KEY,
            label        TEXT NOT NULL,
            uid          TEXT NOT NULL UNIQUE,
            -- The tag's read counter, the highest one ACCEPTED. -1 means no
            -- tap yet; a tap at or below it is a replay and is refused. ONE
            -- counter per tag, so a tap is spent once whatever it clears.
            last_counter INTEGER NOT NULL DEFAULT -1,
            last_tap_at  TEXT,
            created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_gate_tag (
            id           INTEGER PRIMARY KEY,
            node_id      INTEGER NOT NULL REFERENCES qr_node(id),
            tag_id       INTEGER NOT NULL REFERENCES nfc_tag(id),
            days_of_week TEXT,
            active       INTEGER NOT NULL DEFAULT 1,
            created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            UNIQUE (node_id, tag_id)
        )''')
    _split_qr_tags(conn)
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_tap_attempt (
            id        INTEGER PRIMARY KEY,
            tapped_at TEXT NOT NULL,
            node_id   INTEGER,
            tag_id    INTEGER,
            uid       TEXT,
            counter   INTEGER,
            ok        INTEGER NOT NULL,
            reason    TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS assistant_change (
            id         INTEGER PRIMARY KEY,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            method     TEXT NOT NULL,
            path       TEXT NOT NULL,
            body       TEXT,
            reason     TEXT,
            status     INTEGER
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS day_mark (
            role    TEXT NOT NULL,
            weekday INTEGER NOT NULL,
            minute  INTEGER NOT NULL,
            PRIMARY KEY (role, weekday)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS day_mark_day (
            role   TEXT NOT NULL,
            date   TEXT NOT NULL,
            minute INTEGER NOT NULL,
            PRIMARY KEY (role, date)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_override (
            id                     INTEGER PRIMARY KEY,
            node_id                INTEGER NOT NULL REFERENCES qr_node(id),
            date                   TEXT NOT NULL,
            window_start           TEXT NOT NULL,
            window_end             TEXT NOT NULL,
            window_end_offset_days INTEGER DEFAULT 0,
            -- THE DAY IS OFF. A day-level statement that this gate does not run
            -- on this date: qr_judge.applies_on refuses it, so the judge lands
            -- 'n/a' exactly like a non-run weekday and no money moves. The
            -- window columns are still filled on a skip -- with the window the
            -- day RESOLVED to when it was skipped -- so the row says what was
            -- called off, and override_locked can still find the close it locks
            -- against. Skipping is a LOOSENING and takes the same 24h lock the
            -- window drag does; un-skipping re-commits the day and does not.
            skipped                INTEGER NOT NULL DEFAULT 0,
            -- HIDDEN (2026-10-21): a called-off day the calendar does not
            -- draw and is not clipped by. Only ever set WITH skipped -- a day
            -- that charges is never hidden -- so nothing the judge reads
            -- changes; it is a view fact about a day that is already off.
            hidden                 INTEGER NOT NULL DEFAULT 0,
            UNIQUE(node_id, date)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_pending_change (
            id        INTEGER PRIMARY KEY,
            node_id   INTEGER NOT NULL REFERENCES qr_node(id),
            field     TEXT NOT NULL,
            new_value TEXT NOT NULL,
            apply_at  TEXT NOT NULL
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS plan_span (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            date       TEXT NOT NULL,
            start_min  INTEGER NOT NULL,
            end_min    INTEGER NOT NULL,
            area_id    INTEGER REFERENCES area(id),
            -- WHERE the stretch is meant to happen, as the words you typed
            -- (2026-09-14, the author's instruction). Free TEXT, not a row in
            -- `location`: those are Settings' geofences, pinned and offered
            -- to gates, and a place you mean to study is not one of them —
            -- making it one first was a form standing between a double-click
            -- and a word. Nothing judges a span, so nothing needs coordinates.
            location   TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    cols = {r['name'] for r in conn.execute('PRAGMA table_info(plan_span)')}
    if 'location' not in cols:
        conn.execute('ALTER TABLE plan_span ADD COLUMN location TEXT')
        if 'location_id' in cols:
            conn.execute('''UPDATE plan_span SET location =
                              (SELECT name FROM location WHERE id = plan_span.location_id)
                            WHERE location_id IS NOT NULL''')
        conn.commit()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS day_block (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            date        TEXT NOT NULL,
            start_min   INTEGER NOT NULL,
            end_min     INTEGER NOT NULL,
            label       TEXT NOT NULL,
            color       TEXT NOT NULL,
            area_id     INTEGER REFERENCES area(id),
            domain_id   INTEGER,
            location_id INTEGER REFERENCES location(id),
            description TEXT NOT NULL DEFAULT '',
            created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS block_group (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            label      TEXT NOT NULL,
            dur_min    INTEGER NOT NULL DEFAULT 60,
            position   INTEGER,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS now_step (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            text       TEXT NOT NULL,
            more       TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            closed_at  TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS check_in (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            at         TEXT NOT NULL,
            text       TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            told_at    TEXT,
            closed_at  TEXT
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS block_group_task (
            group_id INTEGER NOT NULL REFERENCES block_group(id),
            item_id  INTEGER NOT NULL,
            position INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (group_id, item_id)
        )''')
    try:
        conn.execute('SELECT group_id FROM day_block LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE day_block ADD COLUMN group_id INTEGER')
    if 'gate' not in {r[1] for r in conn.execute('PRAGMA table_info(block_group)')}:
        conn.execute('ALTER TABLE block_group ADD COLUMN gate INTEGER NOT NULL DEFAULT 0')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS day_plan (
            date       TEXT PRIMARY KEY,
            body       TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    if 'replaces' not in {r[1] for r in conn.execute('PRAGMA table_info(day_plan)')}:
        conn.execute('ALTER TABLE day_plan ADD COLUMN replaces INTEGER NOT NULL DEFAULT 0')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS plan_gate (
            id             INTEGER PRIMARY KEY,
            date           TEXT NOT NULL,
            start_min      INTEGER NOT NULL,
            end_min        INTEGER NOT NULL,
            title          TEXT NOT NULL,
            task           TEXT NOT NULL,
            staked_cents   INTEGER,
            checked_at     TEXT,
            sealed_at      TEXT,
            failure_reason TEXT,
            charge_status  TEXT,
            amount_cents   INTEGER,
            charge_id      TEXT,
            judged_at      TEXT,
            notified       TEXT,
            created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            UNIQUE(date, start_min, end_min)
        )''')
    if 'noticed' not in {r[1] for r in conn.execute('PRAGMA table_info(plan_gate)')}:
        conn.execute("ALTER TABLE plan_gate ADD COLUMN noticed TEXT NOT NULL DEFAULT ''")
    if 'strict' not in {r[1] for r in conn.execute('PRAGMA table_info(plan_gate)')}:
        conn.execute('ALTER TABLE plan_gate ADD COLUMN strict INTEGER NOT NULL DEFAULT 0')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS plan_gate_proof (
            id         INTEGER PRIMARY KEY,
            gate_id    INTEGER NOT NULL REFERENCES plan_gate(id),
            kind       TEXT NOT NULL,
            photos     TEXT NOT NULL,
            comment    TEXT NOT NULL DEFAULT '',
            verdict    TEXT,
            reason     TEXT,
            judged_at  TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS study_entry (
            node_id    INTEGER NOT NULL REFERENCES qr_node(id),
            date       TEXT NOT NULL,
            minutes    INTEGER NOT NULL,
            entered_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            PRIMARY KEY (node_id, date)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS easing_pending (
            kind     TEXT NOT NULL,
            row_id   INTEGER NOT NULL,
            field    TEXT NOT NULL,
            value    TEXT,
            apply_at TEXT NOT NULL,
            PRIMARY KEY (kind, row_id, field)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_charge_log (
            id             INTEGER PRIMARY KEY,
            node_id        INTEGER NOT NULL REFERENCES qr_node(id),
            date           TEXT NOT NULL,
            failure_reason TEXT,
            charge_status  TEXT,
            charge_ref     TEXT,
            amount_cents   INTEGER,
            created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            UNIQUE(node_id, date)
        )''')
    conn.execute('''
        CREATE TABLE IF NOT EXISTS qr_commitment (
            id            INTEGER PRIMARY KEY,
            node_id       INTEGER NOT NULL REFERENCES qr_node(id),
            date          TEXT NOT NULL,
            window_start  TEXT,
            window_end    TEXT,
            offset_days   INTEGER,
            terms         TEXT,
            staked_cents  INTEGER,
            checked_at    TEXT,
            sealed_at     TEXT,
            created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            UNIQUE(node_id, date)
        )''')
    ensure_gate_charges(conn)
    conn.execute('''
        CREATE TABLE IF NOT EXISTS schedule_source (
            uid              TEXT PRIMARY KEY,
            kind             TEXT NOT NULL,
            title            TEXT,
            start            TEXT,
            duration         TEXT,
            recurrence_rules TEXT,
            overrides        TEXT,
            entries          TEXT,
            follows          TEXT,
            ends             TEXT,
            used_at          TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            created_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        )''')
    try:
        conn.execute('SELECT skipped FROM qr_override LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE qr_override ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0')
        conn.commit()
    try:
        conn.execute('SELECT hidden FROM qr_override LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE qr_override ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0')
        conn.commit()
    if not conn.execute("SELECT value FROM setting WHERE key = "
                        "'qr_dismissals_retired'").fetchone():
        conn.execute("DELETE FROM timeline_dismissal WHERE type = 'qr'")
        conn.execute("INSERT OR REPLACE INTO setting (key, value) "
                     "VALUES ('qr_dismissals_retired', '1')")
        conn.commit()
    _migrate_time_presets(conn)
    _repair_time_preset_conversion(conn)
    _migrate_journal_metrics(conn)
    _migrate_journal_prompts(conn)
    _adopt_gate_schedules(conn)
    _migrate_easing_pendings(conn)
    _migrate_utc_stamps(conn)
    _retire_operating_experiments(conn)
    for table, col, ddl in (
            ('qr_node', 'proof_mode', "TEXT NOT NULL DEFAULT 'link'"),
            ('qr_scan', 'proof', "TEXT NOT NULL DEFAULT 'link'"),
            ('qr_scan', 'tag_id', 'INTEGER'),
            ('qr_node', 'all_day', 'INTEGER NOT NULL DEFAULT 0')):
        try:
            conn.execute(f'SELECT {col} FROM {table} LIMIT 1')
        except Exception:
            conn.execute(f'ALTER TABLE {table} ADD COLUMN {col} {ddl}')
    try:
        conn.execute('SELECT effective_date FROM easing_pending LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE easing_pending ADD COLUMN effective_date TEXT')
        conn.commit()
    for column, ddl in (('pawn_to_flow_id', 'INTEGER'),
                        ('pawn_minutes', 'INTEGER'),
                        ('pawned_date', 'TEXT'),
                        ('soft_content', 'TEXT'),
                        ('ref_list_id', 'INTEGER'),
                        ('duration_min', 'INTEGER'),
                        ('hours_node_id', 'INTEGER'),
                        ('pending', 'TEXT')):
        try:
            conn.execute(f'SELECT {column} FROM flow_step LIMIT 1')
        except Exception:
            conn.execute(f'ALTER TABLE flow_step ADD COLUMN {column} {ddl}')
            conn.commit()
    try:
        conn.execute('SELECT pending FROM flow LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE flow ADD COLUMN pending TEXT')
        conn.commit()
    try:
        conn.execute('SELECT source_uid FROM flow LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE flow ADD COLUMN source_uid TEXT')
        conn.commit()
    try:
        conn.execute('SELECT period FROM flow LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE flow ADD COLUMN period TEXT')
    try:
        conn.execute('SELECT as_task FROM flow LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE flow ADD COLUMN as_task INTEGER NOT NULL DEFAULT 0')
        conn.execute('ALTER TABLE flow ADD COLUMN days_of_week TEXT')
        conn.execute('ALTER TABLE flow ADD COLUMN area_id INTEGER')
        conn.commit()
    try:
        conn.execute('SELECT flow_id FROM inbox_item LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE inbox_item ADD COLUMN flow_id INTEGER')
        conn.commit()
    conn.execute('''
        CREATE TABLE IF NOT EXISTS flow_task_seed (
            flow_id INTEGER NOT NULL,
            date    TEXT NOT NULL,
            item_id INTEGER,
            PRIMARY KEY (flow_id, date)
        )''')
    conn.commit()
    _add_filing_columns(conn)
    _dissolve_domain_generals(conn)
    _seed_tax_project(conn)
    try:
        conn.execute('SELECT parent_id FROM ref_list LIMIT 1')
    except Exception:
        conn.execute('ALTER TABLE ref_list ADD COLUMN parent_id INTEGER')
        conn.commit()
    for col, decl in (('kind', "TEXT NOT NULL DEFAULT 'list'"), ('body', "TEXT NOT NULL DEFAULT ''")):
        try:
            conn.execute('SELECT %s FROM ref_list LIMIT 1' % col)
        except Exception:
            conn.execute('ALTER TABLE ref_list ADD COLUMN %s %s' % (col, decl))
            conn.commit()
    _routines_to_lists(conn)
    _lists_to_files(conn)
    _ref_items_to_todos(conn)
    _horizon_docs_to_markdown(conn)
    _flatten_subareas(conn)
    conn.executescript('''
        CREATE TABLE IF NOT EXISTS habit_experiment (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            content      TEXT NOT NULL,
            started_on   TEXT NOT NULL,
            status       TEXT NOT NULL DEFAULT 'running',
            resolution   TEXT,
            resolved_on  TEXT,
            outcome      TEXT,
            evaluated_on TEXT,
            created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        CREATE TABLE IF NOT EXISTS habit (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            content       TEXT NOT NULL,
            started_on    TEXT NOT NULL,
            status        TEXT NOT NULL DEFAULT 'forming',
            verdict       TEXT,
            ended_on      TEXT,
            experiment_id INTEGER,
            created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        CREATE TABLE IF NOT EXISTS habit_day (
            habit_id INTEGER NOT NULL,
            date     TEXT NOT NULL,
            mark     TEXT CHECK(mark IS NULL OR mark IN ('ehh','good','great')),
            effort   TEXT CHECK(effort IS NULL OR effort IN ('auto','deliberate')),
            PRIMARY KEY (habit_id, date)
        );
    ''')
    conn.executescript('''
        CREATE TABLE IF NOT EXISTS change_request (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            title       TEXT NOT NULL,
            detail      TEXT NOT NULL,
            status      TEXT NOT NULL DEFAULT 'draft',
            tries       INTEGER NOT NULL DEFAULT 0,
            summary     TEXT NOT NULL DEFAULT '',
            note        TEXT NOT NULL DEFAULT '',
            branch      TEXT NOT NULL DEFAULT '',
            commit_id   TEXT NOT NULL DEFAULT '',
            link        TEXT NOT NULL DEFAULT '',
            created_at  TEXT NOT NULL,
            updated_at  TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS change_chat (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            role        TEXT NOT NULL,
            text        TEXT NOT NULL,
            request_id  INTEGER,
            look_before TEXT,
            created_at  TEXT NOT NULL
        );
    ''')
    _seed_social_axes(conn)
    conn.commit()
    conn.close()
