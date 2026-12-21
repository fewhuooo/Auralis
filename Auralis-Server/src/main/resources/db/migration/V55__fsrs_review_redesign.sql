DROP TABLE IF EXISTS review_lifecycle_commands;
DROP TABLE IF EXISTS review_lifecycle_reviews;
DROP TABLE IF EXISTS review_events;
DROP TABLE IF EXISTS review_states;
DROP TABLE IF EXISTS review_parameter_sets;

UPDATE review_sync_high_water SET seq = 0;

CREATE TABLE review_subject_settings (
    subject_id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    course_end_date DATE,
    concluded BOOLEAN NOT NULL DEFAULT FALSE,
    concluded_at TIMESTAMP WITH TIME ZONE,
    sync_seq BIGINT NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_review_subject_settings_subject
        FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE CASCADE,
    CONSTRAINT fk_review_subject_settings_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT ux_review_subject_settings_user_seq UNIQUE (user_id, sync_seq),
    CONSTRAINT ck_review_subject_settings_sync_seq CHECK (sync_seq > 0),
    CONSTRAINT ck_review_subject_settings_version CHECK (version >= 0)
);

CREATE INDEX ix_review_subject_settings_user ON review_subject_settings (user_id, sync_seq);

CREATE TABLE review_states (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    knowledge_block_id UUID NOT NULL,
    state VARCHAR(16) NOT NULL DEFAULT 'NEW',
    difficulty DOUBLE PRECISION NOT NULL DEFAULT 5.0,
    stability DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    due_at TIMESTAMP WITH TIME ZONE,
    last_reviewed_at TIMESTAMP WITH TIME ZONE,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    last_event_id UUID,
    content_hash VARCHAR(64) NOT NULL,
    sync_seq BIGINT NOT NULL,
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_review_states_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_review_states_knowledge_block
        FOREIGN KEY (knowledge_block_id) REFERENCES knowledge_blocks (id) ON DELETE CASCADE,
    CONSTRAINT ux_review_states_knowledge_block UNIQUE (user_id, knowledge_block_id),
    CONSTRAINT ux_review_states_user_seq UNIQUE (user_id, sync_seq),
    CONSTRAINT ck_review_states_state CHECK (state IN ('NEW', 'LEARNING', 'REVIEW', 'ARCHIVED')),
    CONSTRAINT ck_review_states_difficulty CHECK (difficulty >= 1.0 AND difficulty <= 10.0),
    CONSTRAINT ck_review_states_stability CHECK (stability >= 0.0),
    CONSTRAINT ck_review_states_counters CHECK (reps >= 0 AND lapses >= 0 AND version >= 0),
    CONSTRAINT ck_review_states_sync_seq CHECK (sync_seq > 0)
);

CREATE INDEX ix_review_states_user_due ON review_states (user_id, state, due_at, knowledge_block_id);
CREATE INDEX ix_review_states_user_seq ON review_states (user_id, sync_seq);

CREATE TABLE review_events (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    knowledge_block_id UUID NOT NULL,
    client_event_id UUID NOT NULL,
    action VARCHAR(16) NOT NULL,
    rating VARCHAR(16),
    reviewed_at TIMESTAMP WITH TIME ZONE NOT NULL,
    client_local_date DATE,
    elapsed_days DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    scheduled_days INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    content_hash VARCHAR(64) NOT NULL,
    before_state_json TEXT,
    after_state_json TEXT NOT NULL,
    response_payload TEXT NOT NULL,
    undone_at TIMESTAMP WITH TIME ZONE,
    undo_client_event_id UUID,
    sync_seq BIGINT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_review_events_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_review_events_knowledge_block
        FOREIGN KEY (knowledge_block_id) REFERENCES knowledge_blocks (id) ON DELETE CASCADE,
    CONSTRAINT ux_review_events_user_client_event UNIQUE (user_id, client_event_id),
    CONSTRAINT ux_review_events_user_undo_client UNIQUE (user_id, undo_client_event_id),
    CONSTRAINT ux_review_events_user_seq UNIQUE (user_id, sync_seq),
    CONSTRAINT ck_review_events_action CHECK (action IN ('REVIEW', 'ARCHIVE', 'REOPEN')),
    CONSTRAINT ck_review_events_rating CHECK (rating IS NULL OR rating IN ('AGAIN', 'HARD', 'GOOD', 'EASY')),
    CONSTRAINT ck_review_events_elapsed_days CHECK (elapsed_days >= 0.0),
    CONSTRAINT ck_review_events_scheduled_days CHECK (scheduled_days >= 0),
    CONSTRAINT ck_review_events_duration CHECK (duration_seconds >= 0),
    CONSTRAINT ck_review_events_sync_seq CHECK (sync_seq > 0)
);

CREATE INDEX ix_review_events_user_reviewed ON review_events (user_id, reviewed_at, id);
CREATE INDEX ix_review_events_kb ON review_events (user_id, knowledge_block_id, reviewed_at, id);
