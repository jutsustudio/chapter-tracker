-- chapter-tracker schema, version 1.
-- Timestamps are Unix milliseconds. Dates a person types (started_at, finished_at) are YYYY-MM-DD text.

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value ANY
) STRICT;

-- rev is the sync cursor: every write batch increments it and stamps the rows it touches.
-- session_key signs the web session cookie together with the password, so a stolen cookie
-- cannot be brute-forced offline into the password.
INSERT INTO meta (key, value) VALUES
  ('schema_version', 1),
  ('rev', 0),
  ('show_adult', 0),
  ('title_lang', ''),
  ('session_key', lower(hex(randomblob(32))));

CREATE TABLE work (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('manga', 'manhwa', 'manhua', 'novel', 'oel', 'other')),
  content_rating TEXT NOT NULL DEFAULT 'safe'
                 CHECK (content_rating IN ('safe', 'suggestive', 'erotica', 'pornographic')),
  original_lang  TEXT,
  source_status  TEXT CHECK (source_status IN ('releasing', 'completed', 'hiatus', 'cancelled', 'upcoming', 'unknown')),
  total_chapters REAL,
  cover_url      TEXT
) STRICT;

-- pos keeps the order the titles came in; is_primary marks the main title for its language.
CREATE TABLE work_title (
  work_id    TEXT NOT NULL REFERENCES work (id) ON DELETE CASCADE,
  pos        INTEGER NOT NULL,
  title      TEXT NOT NULL,
  lang       TEXT,
  trait      TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (work_id, pos)
) STRICT, WITHOUT ROWID;

-- One ID per provider value: mangabaka, mangaupdates (base36), mal, anilist, kitsu, shikimori, anime_planet, ann.
CREATE TABLE work_ext_id (
  work_id  TEXT NOT NULL REFERENCES work (id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  ext_id   TEXT NOT NULL,
  PRIMARY KEY (provider, ext_id)
) STRICT, WITHOUT ROWID;

-- A work keeps one ID per provider, so ext_ids reads as a plain {provider: id} object.
CREATE UNIQUE INDEX work_ext_id_work ON work_ext_id (work_id, provider);

-- id is made by the client (UUIDv7 in the web), so entries can be created offline.
-- updated_at is the client's clock and decides last-write-wins; rev is the server's counter.
CREATE TABLE entry (
  id            TEXT PRIMARY KEY,
  work_id       TEXT NOT NULL REFERENCES work (id),
  status        TEXT NOT NULL CHECK (status IN ('reading', 'planned', 'completed', 'paused', 'dropped')),
  chapter       REAL,
  chapter_label TEXT,
  volume        REAL,
  rating        INTEGER CHECK (rating BETWEEN 0 AND 20), -- half-point steps on a 0..10 scale
  started_at    TEXT,
  finished_at   TEXT,
  rereads       INTEGER NOT NULL DEFAULT 0,
  priority      INTEGER NOT NULL DEFAULT 0,             -- 0 none, 1 low, 2 medium, 3 high
  note          TEXT,
  resume_note   TEXT,
  tags          TEXT NOT NULL DEFAULT '[]',              -- JSON array of strings
  updated_at    INTEGER NOT NULL,
  rev           INTEGER NOT NULL,
  deleted_at    INTEGER
) STRICT;

-- A work has at most one live entry; a deleted one stays as a tombstone for /changes.
CREATE UNIQUE INDEX entry_work_live ON entry (work_id) WHERE deleted_at IS NULL;
CREATE INDEX entry_rev ON entry (rev);

-- Bearer tokens for apps. Only the SHA-256 of a token is stored.
CREATE TABLE token (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  hash         TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
) STRICT;
