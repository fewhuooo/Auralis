ALTER TABLE assets ADD COLUMN object_deleted_at TIMESTAMP WITH TIME ZONE;
CREATE INDEX ix_assets_object_deleted_status_updated
    ON assets (object_deleted_at, upload_status, updated_at);
CREATE INDEX ix_parsed_documents_object_deleted_status_updated
    ON parsed_documents (object_deleted_at, status, updated_at);
