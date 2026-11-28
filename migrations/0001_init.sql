-- A household is everyone who shares one pantry. Each household member opens
-- the app with the household's private link; only a hash of its key is stored.
CREATE TABLE households (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Things in the house. kind 'level' uses Full/Half/Low/Gone; kind 'count' uses a number.
CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id),
  name TEXT NOT NULL,
  location TEXT NOT NULL CHECK (location IN ('pantry','fridge','freezer','leftovers')),
  kind TEXT NOT NULL DEFAULT 'level' CHECK (kind IN ('level','count')),
  level TEXT NOT NULL DEFAULT 'full' CHECK (level IN ('full','half','low','gone')),
  count INTEGER NOT NULL DEFAULT 1 CHECK (count >= 0),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX items_household ON items(household_id, deleted_at);

-- "Always have" items: assumed to be in the house unless they are on the to-buy list.
CREATE TABLE staples (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id),
  name TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX staples_household ON staples(household_id, deleted_at);

-- The shopping list. item_id/staple_id link an entry to what it restocks.
-- auto = 1 when the app added it because an item ran low.
CREATE TABLE tobuy (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id),
  name TEXT NOT NULL,
  item_id INTEGER REFERENCES items(id),
  staple_id INTEGER REFERENCES staples(id),
  auto INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);
CREATE INDEX tobuy_household ON tobuy(household_id, deleted_at);

-- AI calls per household per day, to cap spending.
CREATE TABLE ai_usage (
  household_id INTEGER NOT NULL REFERENCES households(id),
  day TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (household_id, day)
);
