-- A flow is a rule with several steps. Rules without one work as before.
ALTER TABLE rules ADD COLUMN flow TEXT;          -- JSON, see public/flow-model.js

-- Every message of a flow is its own row, so each one is sent once and can fail or wait on its own.
ALTER TABLE sends ADD COLUMN node TEXT;          -- the flow step this row sends
ALTER TABLE sends ADD COLUMN via TEXT;           -- "step:exit" that led here
ALTER TABLE sends ADD COLUMN due_at INTEGER;     -- set for steps after a wait
ALTER TABLE sends ADD COLUMN window_at INTEGER;  -- when the person last wrote or tapped; Instagram allows 24 h
CREATE INDEX sends_scheduled ON sends (status, person_id) WHERE status = 'scheduled';
