-- Temporary: photos taken for the AI model accuracy test. Never read into the kitchen list.
-- Drop this table when testing ends.
CREATE TABLE test_photos (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id),
  kind TEXT NOT NULL CHECK (kind IN ('receipt','shelf','item')),
  note TEXT NOT NULL DEFAULT '',
  jpeg BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX test_photos_household ON test_photos(household_id, deleted_at);
