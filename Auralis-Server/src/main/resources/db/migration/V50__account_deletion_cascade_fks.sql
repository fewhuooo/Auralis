ALTER TABLE devices DROP CONSTRAINT fk_devices_user;
ALTER TABLE devices
    ADD CONSTRAINT fk_devices_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE refresh_sessions DROP CONSTRAINT fk_refresh_sessions_user;
ALTER TABLE refresh_sessions
    ADD CONSTRAINT fk_refresh_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE refresh_sessions DROP CONSTRAINT fk_refresh_sessions_device;
ALTER TABLE refresh_sessions
    ADD CONSTRAINT fk_refresh_sessions_device FOREIGN KEY (device_id) REFERENCES devices (id) ON DELETE CASCADE;

ALTER TABLE refresh_sessions DROP CONSTRAINT fk_refresh_sessions_replacement;
ALTER TABLE refresh_sessions
    ADD CONSTRAINT fk_refresh_sessions_replacement FOREIGN KEY (replaced_by_session_id) REFERENCES refresh_sessions (id) ON DELETE SET NULL;

ALTER TABLE subjects DROP CONSTRAINT fk_subjects_user;
ALTER TABLE subjects
    ADD CONSTRAINT fk_subjects_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE knowledge_blocks DROP CONSTRAINT fk_knowledge_blocks_user;
ALTER TABLE knowledge_blocks
    ADD CONSTRAINT fk_knowledge_blocks_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE knowledge_blocks DROP CONSTRAINT fk_knowledge_blocks_subject;
ALTER TABLE knowledge_blocks
    ADD CONSTRAINT fk_knowledge_blocks_subject FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE CASCADE;

ALTER TABLE tasks DROP CONSTRAINT fk_tasks_user;
ALTER TABLE tasks
    ADD CONSTRAINT fk_tasks_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE tasks DROP CONSTRAINT fk_tasks_subject;
ALTER TABLE tasks
    ADD CONSTRAINT fk_tasks_subject FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE CASCADE;

ALTER TABLE assets DROP CONSTRAINT fk_assets_user;
ALTER TABLE assets
    ADD CONSTRAINT fk_assets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE sources DROP CONSTRAINT fk_sources_user;
ALTER TABLE sources
    ADD CONSTRAINT fk_sources_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE sources DROP CONSTRAINT fk_sources_subject;
ALTER TABLE sources
    ADD CONSTRAINT fk_sources_subject FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE CASCADE;

ALTER TABLE sources DROP CONSTRAINT fk_sources_asset;
ALTER TABLE sources
    ADD CONSTRAINT fk_sources_asset FOREIGN KEY (asset_id) REFERENCES assets (id) ON DELETE CASCADE;

ALTER TABLE knowledge_blocks DROP CONSTRAINT fk_knowledge_blocks_source;
ALTER TABLE knowledge_blocks
    ADD CONSTRAINT fk_knowledge_blocks_source FOREIGN KEY (source_id) REFERENCES sources (id) ON DELETE SET NULL;

ALTER TABLE relations DROP CONSTRAINT fk_relations_user;
ALTER TABLE relations
    ADD CONSTRAINT fk_relations_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE notes DROP CONSTRAINT fk_notes_user;
ALTER TABLE notes
    ADD CONSTRAINT fk_notes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE notes DROP CONSTRAINT fk_notes_subject;
ALTER TABLE notes
    ADD CONSTRAINT fk_notes_subject FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE CASCADE;

ALTER TABLE messages DROP CONSTRAINT fk_messages_reply_to_message;
ALTER TABLE messages
    ADD CONSTRAINT fk_messages_reply_to_message FOREIGN KEY (reply_to_message_id) REFERENCES messages (id) ON DELETE SET NULL;
