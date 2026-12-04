DELETE FROM change_log WHERE resource_type = 'RELATION';
DELETE FROM inbound_mutations WHERE resource_type = 'RELATION';

ALTER TABLE change_log DROP CONSTRAINT ck_change_log_resource_type;
ALTER TABLE change_log ADD CONSTRAINT ck_change_log_resource_type CHECK (
    resource_type IN ('SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'NOTE')
);

ALTER TABLE inbound_mutations DROP CONSTRAINT ck_inbound_mutations_resource_type;
ALTER TABLE inbound_mutations ADD CONSTRAINT ck_inbound_mutations_resource_type CHECK (
    resource_type IN ('SUBJECT', 'SOURCE', 'KNOWLEDGE_BLOCK', 'TASK', 'NOTE')
);

DROP TABLE IF EXISTS relations;

ALTER TABLE knowledge_blocks DROP COLUMN IF EXISTS color_override;
