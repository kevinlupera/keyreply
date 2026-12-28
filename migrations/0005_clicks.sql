-- NULL: this message went out without a counted link. 0: with one that nobody opened yet. Otherwise when it was first opened.
ALTER TABLE sends ADD COLUMN clicked_at INTEGER;
