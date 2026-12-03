ALTER TABLE ai_credentials
    ALTER COLUMN chat_model TYPE VARCHAR(240);

ALTER TABLE messages
    ALTER COLUMN model TYPE VARCHAR(240);

ALTER TABLE ai_usage_reservations
    ALTER COLUMN model TYPE VARCHAR(240);
