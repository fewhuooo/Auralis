package com.auralis.app;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class CoreDomainSchemaTests {

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void appliesCoreDomainMigrationAndCreatesRequiredTables() {
        assertThat(jdbcTemplate.queryForObject(
                "select version from flyway_schema_history where version = '2'", String.class))
                .isEqualTo("2");

        assertThat(tableExists("subjects")).isTrue();
        assertThat(tableExists("knowledge_blocks")).isTrue();
        assertThat(tableExists("tasks")).isTrue();
    }

    @Test
    void coreResourcesHaveCommonVersionAndSoftDeleteFields() {
        assertThat(columnExists("subjects", "version")).isTrue();
        assertThat(columnExists("subjects", "deleted_at")).isTrue();
        assertThat(columnExists("knowledge_blocks", "version")).isTrue();
        assertThat(columnExists("knowledge_blocks", "deleted_at")).isTrue();
        assertThat(columnExists("tasks", "version")).isTrue();
        assertThat(columnExists("tasks", "deleted_at")).isTrue();
    }

    @Test
    void removesSubjectTaskAndKnowledgeBlockColorColumns() {
        assertThat(jdbcTemplate.queryForObject(
                "select version from flyway_schema_history where version = '19'", String.class))
                .isEqualTo("19");
        assertThat(columnExists("subjects", "color")).isFalse();
        assertThat(columnExists("knowledge_blocks", "color_override")).isFalse();
        assertThat(columnExists("tasks", "color_override")).isFalse();
    }

    @Test
    void appliesV54RemovesRelationTableAndKnowledgeBlockColorOverride() {
        assertThat(jdbcTemplate.queryForObject(
                "select version from flyway_schema_history where version = '54'", String.class))
                .isEqualTo("54");
        assertThat(tableExists("relations")).isFalse();
        assertThat(columnExists("knowledge_blocks", "color_override")).isFalse();
    }

    @Test
    void appliesV51DropsUnusedIsDefaultColumnFromSubjects() {
        assertThat(jdbcTemplate.queryForObject(
                "select version from flyway_schema_history where version = '51'", String.class))
                .isEqualTo("51");
        assertThat(columnExists("subjects", "is_default")).isFalse();
    }

    @Test
    void appliesV52AddsObjectDeletedAtToAssets() {
        assertThat(jdbcTemplate.queryForObject(
                "select version from flyway_schema_history where version = '52'", String.class))
                .isEqualTo("52");
        assertThat(columnExists("assets", "object_deleted_at")).isTrue();
    }

    @Test
    void appliesV53WidensAiModelColumnsTo240() {
        assertThat(jdbcTemplate.queryForObject(
                "select version from flyway_schema_history where version = '53'", String.class))
                .isEqualTo("53");
        assertThat(columnLength("ai_credentials", "chat_model")).isEqualTo(240);
        assertThat(columnLength("messages", "model")).isEqualTo(240);
        assertThat(columnLength("ai_usage_reservations", "model")).isEqualTo(240);
    }

    private Integer columnLength(String tableName, String columnName) {
        return jdbcTemplate.queryForObject(
                "select character_maximum_length from information_schema.columns "
                        + "where lower(table_schema) = 'public' and lower(table_name) = ? "
                        + "and lower(column_name) = ?",
                Integer.class,
                tableName.toLowerCase(),
                columnName.toLowerCase());
    }

    private boolean tableExists(String tableName) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "select count(*) > 0 from information_schema.tables "
                        + "where lower(table_schema) = 'public' and lower(table_name) = ?",
                Boolean.class,
                tableName.toLowerCase()));
    }

    private boolean columnExists(String tableName, String columnName) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "select count(*) > 0 from information_schema.columns "
                        + "where lower(table_schema) = 'public' and lower(table_name) = ? "
                        + "and lower(column_name) = ?",
                Boolean.class,
                tableName.toLowerCase(),
                columnName.toLowerCase()));
    }
}
