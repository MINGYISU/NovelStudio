-- 006_passage_notes: private passage notes, their history, and the notes a section snapshot held
-- (NOTE-01..09, ARCHITECTURE §5, M13)

CREATE TABLE author_notes (
  id            TEXT PRIMARY KEY,
  book_id       TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  node_id       TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  body          TEXT NOT NULL,
  excerpt       TEXT NOT NULL DEFAULT '',     -- the passage as first selected
  rev           INTEGER NOT NULL DEFAULT 0,   -- optimistic concurrency for note writes
  anchor_state  TEXT NOT NULL,                -- 'present' | 'missing'
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX author_notes_node ON author_notes(node_id);
CREATE INDEX author_notes_book ON author_notes(book_id);

CREATE TABLE author_note_revisions (
  id          TEXT PRIMARY KEY,
  note_id     TEXT NOT NULL REFERENCES author_notes(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  excerpt     TEXT NOT NULL DEFAULT '',
  deleted     INTEGER NOT NULL DEFAULT 0,     -- the note was deleted when this state was replaced
  created_at  TEXT NOT NULL
);
CREATE INDEX author_note_revisions_note ON author_note_revisions(note_id);

CREATE TABLE snapshot_notes (
  snapshot_id  TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  note_id      TEXT NOT NULL REFERENCES author_notes(id) ON DELETE CASCADE,
  body         TEXT NOT NULL,
  excerpt      TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (snapshot_id, note_id)
);
CREATE INDEX snapshot_notes_note ON snapshot_notes(note_id);
