-- Private confirmation cards survive process restarts. The opaque token
-- identifies a request, never a user or an authorization to deliver.
CREATE TABLE IF NOT EXISTS private_handoffs (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  payload TEXT NOT NULL,
  expires INTEGER NOT NULL,
  card_id INTEGER
);
CREATE INDEX IF NOT EXISTS handoff_expiry ON private_handoffs(expires);

-- Telegram message IDs are unique inside a chat only.
CREATE TABLE IF NOT EXISTS media_requests (
  peer_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  query TEXT NOT NULL,
  peer TEXT NOT NULL,
  lang TEXT NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY (peer_id, message_id)
);
CREATE INDEX IF NOT EXISTS media_expiry ON media_requests(expires);
