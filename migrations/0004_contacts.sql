-- Everyone who has written a keyword, with the labels the owner gives them. What they wrote is never stored.
CREATE TABLE contacts (
  person_id TEXT PRIMARY KEY,
  username TEXT,                   -- NULL until Instagram names them: messages and stories do not
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX contacts_seen ON contacts (last_seen_at);

CREATE TABLE contact_tags (
  person_id TEXT NOT NULL REFERENCES contacts (person_id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (person_id, tag)
);
CREATE INDEX contact_tags_tag ON contact_tags (tag);

-- Installs that already have activity start with those people.
INSERT INTO contacts (person_id, username, first_seen_at, last_seen_at)
SELECT person_id, MAX(username), MIN(created_at), MAX(created_at) FROM sends GROUP BY person_id;
