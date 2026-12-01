ALTER TABLE focus_sessions ADD COLUMN user_seq BIGINT;

MERGE INTO focus_sessions t
USING (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at ASC, id ASC) AS rn
    FROM focus_sessions
) src
ON (t.id = src.id)
WHEN MATCHED THEN UPDATE SET user_seq = src.rn;

ALTER TABLE focus_sessions ALTER COLUMN user_seq SET NOT NULL;
ALTER TABLE focus_sessions ADD CONSTRAINT uq_focus_sessions_user_seq UNIQUE (user_id, user_seq);
ALTER TABLE focus_sessions ADD CONSTRAINT ck_focus_sessions_user_seq CHECK (user_seq > 0);

CREATE TABLE review_sync_high_water (
    user_id UUID PRIMARY KEY,
    seq BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT fk_review_sync_high_water_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT ck_review_sync_high_water_seq CHECK (seq >= 0)
);

ALTER TABLE review_states ADD COLUMN sync_seq BIGINT;

MERGE INTO review_states t
USING (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at ASC, knowledge_block_id ASC) AS rn
    FROM review_states
) src
ON (t.id = src.id)
WHEN MATCHED THEN UPDATE SET sync_seq = src.rn;

ALTER TABLE review_states ALTER COLUMN sync_seq SET NOT NULL;
ALTER TABLE review_states ADD CONSTRAINT uq_review_states_user_seq UNIQUE (user_id, sync_seq);
ALTER TABLE review_states ADD CONSTRAINT ck_review_states_sync_seq CHECK (sync_seq > 0);

INSERT INTO review_sync_high_water (user_id, seq)
SELECT user_id, MAX(sync_seq)
FROM review_states
GROUP BY user_id;
