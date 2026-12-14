-- Separate the scheduled time from a worker's renewable claim. On upgrade
-- older running jobs have no live worker and may have a saved continuation.
ALTER TABLE tasks ADD COLUMN claim_id TEXT;
ALTER TABLE tasks ADD COLUMN lease_until INTEGER;
UPDATE tasks SET status = 'pending', attempts = 0 WHERE status = 'running';
CREATE INDEX idx_tasks_lease ON tasks(lease_until) WHERE status = 'running';

-- A replayed Telegram command must not create another scheduled reminder.
ALTER TABLE tasks ADD COLUMN source_message_id INTEGER;
CREATE UNIQUE INDEX idx_tasks_message ON tasks(chat_id, source_message_id)
  WHERE source_message_id IS NOT NULL;
CREATE INDEX idx_digest_chat_pending ON digest_queue(user_id, chat_id, created_at)
  WHERE flushed_at IS NULL;
