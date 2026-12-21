package com.auralis.app;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class V54RemoveRelationAndKbColorMigrationTests {

    private SingleConnectionDataSource dataSource;
    private JdbcTemplate jdbc;

    @AfterEach
    void teardown() {
        if (dataSource != null) {
            dataSource.destroy();
        }
    }

    @Test
    void migratesFromV53DroppingRelationsRelationSyncRowsAndKnowledgeBlockColorOverride() {
        dataSource = new SingleConnectionDataSource(
                "jdbc:h2:mem:v54migration" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1",
                "sa", "", true);
        jdbc = new JdbcTemplate(dataSource);
        Flyway.configure().dataSource(dataSource).target("53").load().migrate();

        UUID userId = UUID.randomUUID();
        UUID deviceId = UUID.randomUUID();
        UUID subjectId = UUID.randomUUID();
        UUID blockId = UUID.randomUUID();
        UUID relationId = UUID.randomUUID();

        jdbc.update("INSERT INTO users (id, username, normalized_username, password_hash, status) "
                + "VALUES (?, 'v54user', 'v54user', 'hash', 'ACTIVE')", userId);
        jdbc.update("INSERT INTO devices (id, user_id, device_id, name, platform) "
                + "VALUES (?, ?, 'dev-v54', 'Device', 'WEB')", deviceId, userId);
        jdbc.update("INSERT INTO subjects (id, user_id, name, sort_key) VALUES (?, ?, 'Math', '001')",
                subjectId, userId);
        jdbc.update("INSERT INTO knowledge_blocks (id, user_id, subject_id, title, content, color_override) "
                + "VALUES (?, ?, ?, 'Theorem', 'Proof', '#112233')", blockId, userId, subjectId);
        jdbc.update("INSERT INTO relations (id, user_id, source_type, source_id, target_type, target_id, type) "
                + "VALUES (?, ?, 'SUBJECT', ?, 'KNOWLEDGE_BLOCK', ?, 'CONTAINS')",
                relationId, userId, subjectId, blockId);
        jdbc.update("INSERT INTO change_log (id, user_id, cursor, resource_type, resource_id, mutation_type, payload, version) "
                + "VALUES (?, ?, 1, 'RELATION', ?, 'CREATE', '{}', 0)", UUID.randomUUID(), userId, relationId);
        jdbc.update("INSERT INTO change_log (id, user_id, cursor, resource_type, resource_id, mutation_type, payload, version) "
                + "VALUES (?, ?, 2, 'NOTE', ?, 'CREATE', '{}', 0)", UUID.randomUUID(), userId, UUID.randomUUID());
        jdbc.update("INSERT INTO inbound_mutations (id, user_id, device_id, client_mutation_id, request_hash, "
                + "decision, resource_type, resource_id, mutation_type) "
                + "VALUES (?, ?, ?, 'mut-rel', 'hash-rel', 'APPLIED', 'RELATION', ?, 'CREATE')",
                UUID.randomUUID(), userId, deviceId, relationId);
        jdbc.update("INSERT INTO inbound_mutations (id, user_id, device_id, client_mutation_id, request_hash, "
                + "decision, resource_type, resource_id, mutation_type) "
                + "VALUES (?, ?, ?, 'mut-kb', 'hash-kb', 'APPLIED', 'KNOWLEDGE_BLOCK', ?, 'CREATE')",
                UUID.randomUUID(), userId, deviceId, blockId);

        Flyway flyway = Flyway.configure().dataSource(dataSource).load();
        flyway.migrate();

        assertThat(flyway.info().current().getVersion().getVersion()).isEqualTo("55");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'RELATIONS'",
                Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'KNOWLEDGE_BLOCKS' AND COLUMN_NAME = 'COLOR_OVERRIDE'",
                Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM change_log WHERE resource_type = 'RELATION'", Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM change_log WHERE resource_type = 'NOTE'", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM inbound_mutations WHERE resource_type = 'RELATION'", Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM inbound_mutations WHERE resource_type = 'KNOWLEDGE_BLOCK'", Integer.class))
                .isEqualTo(1);

        assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO change_log (id, user_id, cursor, resource_type, resource_id, mutation_type, payload, version) "
                        + "VALUES (?, ?, 3, 'RELATION', ?, 'CREATE', '{}', 0)",
                UUID.randomUUID(), userId, UUID.randomUUID()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO inbound_mutations (id, user_id, device_id, client_mutation_id, request_hash, "
                        + "decision, resource_type, resource_id, mutation_type) "
                        + "VALUES (?, ?, ?, 'mut-rel-2', 'hash-rel-2', 'APPLIED', 'RELATION', ?, 'CREATE')",
                UUID.randomUUID(), userId, deviceId, UUID.randomUUID()))
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
