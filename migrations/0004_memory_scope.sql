-- Jinx AI — v8: user-scope memory (facts that FOLLOW THE USER across chats).

-- scope = 'chat'  → belongs to this conversation only (group context, shared notes)
-- scope = 'user'  → belongs to the PERSON: injected in every chat they speak in
--                   (their name, preferences, projects, decisions)
-- In private chats the two coincide (chat_id == user_id); rows there keep
-- scope='chat' so nothing changes for existing data.
ALTER TABLE memories ADD COLUMN scope TEXT NOT NULL DEFAULT 'chat';
CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(chat_id, scope, ts DESC);
