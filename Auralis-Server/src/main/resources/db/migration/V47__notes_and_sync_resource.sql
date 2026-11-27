CREATE TABLE notes (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    subject_id UUID NOT NULL,
    source_id UUID,
    note_kind VARCHAR(24) NOT NULL,
    title VARCHAR(240) NOT NULL,
    content_markdown TEXT NOT NULL,
    source_ingestion_revision UUID,
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    deleted_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT fk_notes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_notes_subject FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE RESTRICT,
    CONSTRAINT fk_notes_source FOREIGN KEY (source_id) REFERENCES sources (id) ON DELETE SET NULL,
    CONSTRAINT ck_notes_kind CHECK (note_kind IN ('FILE_AI', 'SUBJECT_AI', 'STANDALONE')),
    CONSTRAINT ck_notes_title_not_blank CHECK (TRIM(title) <> ''),
    CONSTRAINT ck_notes_version CHECK (version >= 0)
);

CREATE INDEX ix_notes_user_active
    ON notes (user_id, deleted_at, updated_at, id);

CREATE INDEX ix_notes_subject_active
    ON notes (subject_id, deleted_at, updated_at, id);

CREATE INDEX ix_notes_source_kind_active
    ON notes (user_id, source_id, note_kind, deleted_at);

ALTER TABLE change_log DROP CONSTRAINT ck_change_log_resource_type;
ALTER TABLE change_log ADD CONSTRAINT ck_change_log_resource_type CHECK (
    resource_type IN ('SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'RELATION', 'NOTE')
);

ALTER TABLE inbound_mutations DROP CONSTRAINT ck_inbound_mutations_resource_type;
ALTER TABLE inbound_mutations ADD CONSTRAINT ck_inbound_mutations_resource_type CHECK (
    resource_type IN ('SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'RELATION', 'NOTE')
);
