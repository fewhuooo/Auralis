package com.auralis.app;

import com.auralis.app.identity.AccountDeletionCleanupService;
import com.auralis.app.identity.AccountDeletionObjectKeyProvider;
import com.auralis.app.identity.IdentityException;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.ai.OverviewGenerationCoordinator;
import com.auralis.app.ai.OverviewHistoricalFixtures;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@EnabledIfSystemProperty(named = "auralis.postgres.it", matches = "true")
@SpringBootTest(classes = {AuralisApplication.class, AccountDeletionCleanupPostgresIntegrationTests.MicrosecondClockConfiguration.class})
@ActiveProfiles("postgres-it")
class AccountDeletionCleanupPostgresIntegrationTests {

    private static final String TEST_SCHEMA = "account_deletion_it_"
            + UUID.randomUUID().toString().replace("-", "");

    @TestConfiguration(proxyBeanMethods = false)
    static class MicrosecondClockConfiguration {
        @Bean
        @Primary
        Clock testClock() {
            return Clock.fixed(Instant.parse("2026-10-13T03:11:06.432415600Z"), ZoneOffset.UTC);
        }
    }

    @Autowired private JdbcTemplate appJdbc;
    @Autowired private IdentityService identityService;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private OverviewGenerationCoordinator overviewGenerationCoordinator;
    @Autowired private List<AccountDeletionObjectKeyProvider> objectKeyProviders;

    @DynamicPropertySource
    static void databaseProperties(DynamicPropertyRegistry registry) throws SQLException {
        String url = taskOwnedPostgresUrl();
        try (Connection connection = DriverManager.getConnection(url, "postgres", "");
                Statement statement = connection.createStatement()) {
            statement.execute("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public");
            String vectorSchema;
            try (ResultSet result = statement.executeQuery(
                    "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace "
                            + "WHERE e.extname = 'vector'")) {
                if (!result.next()) {
                    throw new SQLException("PostgreSQL vector extension was not installed");
                }
                vectorSchema = result.getString(1);
            }
            if (!"public".equals(vectorSchema)) {
                statement.execute("ALTER EXTENSION vector SET SCHEMA public");
            }
            statement.execute("create schema " + TEST_SCHEMA);
        }
        registry.add("spring.datasource.url", () -> testSchemaUrl(url));
        registry.add("spring.datasource.username", () -> "postgres");
        registry.add("spring.datasource.password", () -> "");
        registry.add("spring.datasource.hikari.connection-init-sql", () -> "SET TIME ZONE 'America/Los_Angeles'");
        registry.add("spring.flyway.default-schema", () -> TEST_SCHEMA);
        registry.add("spring.flyway.schemas", () -> TEST_SCHEMA);
    }

    private static String taskOwnedPostgresUrl() {
        String url = System.getProperty("auralis.usage.postgres.url");
        if (url == null || !url.matches("jdbc:postgresql://127\\.0\\.0\\.1:\\d+/[A-Za-z0-9_]+")) {
            throw new IllegalStateException("A task-owned loopback PostgreSQL URL is required");
        }
        return url;
    }

    private static String testSchemaUrl(String url) {
        return url + "?currentSchema=" + TEST_SCHEMA + ",public";
    }

    @Test
    void cleansSyntheticJobAndReconcilesLateObjectsUsingPostgresTimestampWithTimezoneBindings() {
        TimeZone originalDefaultTimeZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Hong_Kong"));
        try {
            cleansSyntheticJobAndReconcilesLateObjectsAcrossDifferentTimeZones();
        } finally {
            TimeZone.setDefault(originalDefaultTimeZone);
        }
    }

    @Test
    void requestAccountDeletionBindsUtcOffsetDateTimeForPostgresTimestampWithTimezoneColumns() {
        TimeZone originalDefaultTimeZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Hong_Kong"));
        try {
            JdbcTemplate jdbc = appJdbc;
            assertThat(jdbc.queryForObject("show time zone", String.class)).isEqualTo("America/Los_Angeles");
            Instant requestedAt = Instant.parse("2026-10-13T03:11:06.432415600Z");
            Instant persistedAt = Instant.parse("2026-10-13T03:11:06.432416Z");
            UUID userId = UUID.randomUUID();
            String passwordHash = passwordEncoder.encode("correct-password");
            jdbc.update("insert into users (id, username, normalized_username, password_hash, status) "
                    + "values (?, ?, ?, ?, 'ACTIVE')",
                    userId, "delete-test", "delete-test-" + userId, passwordHash);

            var response = identityService.requestAccountDeletion(userId, "correct-password");

            assertThat(response.status()).isEqualTo("PENDING");
            assertThat(response.requestedAt()).isEqualTo(requestedAt);
            assertThat(readJobInstant(jdbc, "requested_at", response.id())).isEqualTo(persistedAt);
            assertThat(readJobInstant(jdbc, "not_before", response.id()))
                    .isEqualTo(persistedAt.plusSeconds(360));
            assertThat(jdbc.queryForObject(
                    "select user_id from account_deletion_jobs where id = ?", UUID.class, response.id()))
                    .isEqualTo(userId);
        } finally {
            TimeZone.setDefault(originalDefaultTimeZone);
        }
    }

    @Test
    void offsetDateTimeBindingsRoundToPostgresMicrosecondsAcrossTieAndSecondCarry() {
        JdbcTemplate jdbc = appJdbc;
        assertThat(jdbc.queryForObject("show time zone", String.class)).isEqualTo("America/Los_Angeles");

        assertThat(roundTripOffset(jdbc, OffsetDateTime.parse("2026-10-13T08:41:06.432415499+05:30")))
                .isEqualTo(Instant.parse("2026-10-13T03:11:06.432415Z"));
        assertThat(roundTripOffset(jdbc, OffsetDateTime.parse("2026-10-13T08:41:06.432415500+05:30")))
                .isEqualTo(Instant.parse("2026-10-13T03:11:06.432416Z"));
        assertThat(roundTripOffset(jdbc, OffsetDateTime.parse("2026-10-13T08:41:06.999999600+05:30")))
                .isEqualTo(Instant.parse("2026-10-13T03:11:07Z"));
    }

    @Test
    void validRequestRunsThroughPostgresCleanupAndRemovesAccountData() {
        UUID userId = UUID.randomUUID();
        String password = "correct-password";
        jdbcInsertSyntheticUser(userId, password);
        UUID subjectId = UUID.randomUUID();
        UUID taskId = UUID.randomUUID();
        UUID assetId = UUID.randomUUID();
        String objectKey = "users/" + userId + "/assets/account-deletion-regression.bin";
        appJdbc.update("insert into subjects (id, user_id, name, sort_key) values (?, ?, 'Deletion regression', '')",
                subjectId, userId);
        appJdbc.update("insert into tasks (id, user_id, subject_id, title, status, sort_key) "
                        + "values (?, ?, ?, 'Deletion regression', 'TODO', '')",
                taskId, userId, subjectId);
        appJdbc.update("insert into assets (id, user_id, object_key, original_name, size_bytes, mime_type, upload_status) "
                        + "values (?, ?, ?, 'account-deletion-regression.bin', 4, 'application/octet-stream', 'READY')",
                assetId, userId, objectKey);
        var generationRequest = new OverviewGenerationCoordinator.Request(userId, UUID.randomUUID(), "SUBJECT",
                UUID.randomUUID(), null, HASH_A, HASH_B, HASH_C, "overview-v1");
        var generation = overviewGenerationCoordinator.acquire(generationRequest);
        OverviewHistoricalFixtures.insertCheckpoint(appJdbc, generation.lease(), "MAP:1", "{\"schemaVersion\":1,\"title\":\"private map\"}");

        var response = identityService.requestAccountDeletion(userId, password);

        assertThat(response.status()).isEqualTo("PENDING");
        assertThat(appJdbc.queryForObject("select status from users where id = ?", String.class, userId))
                .isEqualTo("DISABLED");
        Instant cleanupTime = response.requestedAt().plusSeconds(1);
        appJdbc.update("update account_deletion_jobs set not_before = ? where id = ?",
                OffsetDateTime.ofInstant(response.requestedAt().minusSeconds(1), ZoneOffset.UTC), response.id());
        List<String> deletedKeys = new ArrayList<>();
        AccountDeletionCleanupService cleanup = new AccountDeletionCleanupService(
                appJdbc, deletedKeys::add, objectKeyProviders, transactionManager, Clock.fixed(cleanupTime, ZoneOffset.UTC));

        cleanup.processPending();

        assertThat(deletedKeys).containsExactly(objectKey);
        assertThat(appJdbc.queryForObject(
                "select status from account_deletion_jobs where id = ?", String.class, response.id()))
                .isEqualTo("COMPLETED");
        assertThat(appJdbc.queryForObject("select count(*) from users where id = ?", Integer.class, userId)).isZero();
        assertThat(appJdbc.queryForObject("select count(*) from subjects where id = ?", Integer.class, subjectId)).isZero();
        assertThat(appJdbc.queryForObject("select count(*) from tasks where id = ?", Integer.class, taskId)).isZero();
        assertThat(appJdbc.queryForObject("select count(*) from assets where id = ?", Integer.class, assetId)).isZero();
        assertThat(appJdbc.queryForObject("select count(*) from overview_generations where id = ?", Integer.class,
                generation.generationId())).isZero();
        assertThat(appJdbc.queryForObject("select count(*) from overview_generation_requests where request_id = ?",
                Integer.class, generationRequest.requestId())).isZero();
        assertThat(appJdbc.queryForObject("select count(*) from overview_generation_checkpoints where generation_id = ?",
                Integer.class, generation.generationId())).isZero();
    }

    @Test
    void wrongDeletionPasswordLeavesUserActiveAndDoesNotCreateJob() {
        UUID userId = UUID.randomUUID();
        jdbcInsertSyntheticUser(userId, "correct-password");

        assertThatThrownBy(() -> identityService.requestAccountDeletion(userId, "wrong-password"))
                .isInstanceOf(IdentityException.class);

        assertThat(appJdbc.queryForObject("select status from users where id = ?", String.class, userId))
                .isEqualTo("ACTIVE");
        assertThat(appJdbc.queryForObject(
                "select count(*) from account_deletion_jobs where user_id = ?", Integer.class, userId)).isZero();
    }

    @Test
    void accountDeletionCascadesEveryUserOwnedTableAndLeavesBystanderIntact() {
        UUID deletingUserId = UUID.randomUUID();
        UUID retainedUserId = UUID.randomUUID();
        String password = "correct-password";
        jdbcInsertSyntheticUser(deletingUserId, password);
        jdbcInsertSyntheticUser(retainedUserId, password);

        OffsetDateTime ts = OffsetDateTime.ofInstant(Instant.parse("2026-10-13T03:11:06Z"), ZoneOffset.UTC);
        CascadeSeed deletingSeed = seedUserCascadeGraph(deletingUserId, "del", ts);
        CascadeSeed retainedSeed = seedUserCascadeGraph(retainedUserId, "keep", ts);

        var response = identityService.requestAccountDeletion(deletingUserId, password);
        assertThat(response.status()).isEqualTo("PENDING");
        appJdbc.update("update account_deletion_jobs set not_before = ? where id = ?",
                ts.minusSeconds(1), response.id());

        List<String> deletedKeys = new ArrayList<>();
        AccountDeletionCleanupService cleanup = new AccountDeletionCleanupService(
                appJdbc, deletedKeys::add, objectKeyProviders, transactionManager,
                Clock.fixed(response.requestedAt().plusSeconds(1), ZoneOffset.UTC));

        assertThat(cleanup.processPending()).isEqualTo(1);
        assertThat(deletedKeys).containsExactlyInAnyOrder(
                deletingSeed.assetObjectKey(), deletingSeed.parsedObjectKey());
        assertThat(appJdbc.queryForObject(
                "select status from account_deletion_jobs where id = ?", String.class, response.id()))
                .isEqualTo("COMPLETED");
        assertThat(appJdbc.queryForObject("select count(*) from users where id = ?", Integer.class, deletingUserId))
                .isZero();
        assertThat(appJdbc.queryForObject("select user_id from ai_usage_reservations where id = ?",
                UUID.class, deletingSeed.reservationId())).isNull();
        assertThat(appJdbc.queryForObject("select charged_tokens from ai_usage_reservations where id = ?",
                Long.class, deletingSeed.reservationId())).isEqualTo(9L);

        // Full-schema PostgreSQL metadata guard: every user_id-bearing table (except account_deletion_jobs) must have 0 rows.
        List<String> userIdTables = appJdbc.queryForList(
                "select table_name from information_schema.columns "
                        + "where table_schema = ? and column_name = 'user_id' order by table_name",
                String.class, TEST_SCHEMA);
        assertThat(userIdTables.size()).isGreaterThanOrEqualTo(35);
        for (String table : userIdTables) {
            if ("account_deletion_jobs".equals(table)) {
                continue;
            }
            Integer remaining = appJdbc.queryForObject(
                    "select count(*) from " + table + " where user_id = ?", Integer.class, deletingUserId);
            assertThat(remaining).as("Table %s must have 0 rows for deleted user", table).isZero();
        }

        // Full-schema FK metadata guard: every FK referencing users(id) must be CASCADE or SET NULL.
        List<String> nonCascadingUserFks = appJdbc.query("""
                select tc.table_name || '.' || tc.constraint_name || ':' || rc.delete_rule
                from information_schema.referential_constraints rc
                join information_schema.table_constraints tc
                  on tc.constraint_schema = rc.constraint_schema
                 and tc.constraint_name = rc.constraint_name
                join information_schema.constraint_column_usage ccu
                  on ccu.constraint_schema = rc.unique_constraint_schema
                 and ccu.constraint_name = rc.unique_constraint_name
                where tc.constraint_schema = ?
                  and tc.constraint_type = 'FOREIGN KEY'
                  and ccu.table_schema = ?
                  and ccu.table_name = 'users'
                  and ccu.column_name = 'id'
                order by tc.table_name, tc.constraint_name
                """, (rs, rowNum) -> rs.getString(1), TEST_SCHEMA, TEST_SCHEMA);
        assertThat(nonCascadingUserFks.size()).isGreaterThanOrEqualTo(20);
        assertThat(nonCascadingUserFks)
                .allMatch(entry -> entry.endsWith(":CASCADE") || entry.endsWith(":SET NULL"));

        // Retained bystander account and all its linked records must stay untouched.
        assertThat(appJdbc.queryForObject("select count(*) from users where id = ?", Integer.class, retainedUserId))
                .isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from refresh_sessions where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(2);
        assertThat(appJdbc.queryForObject("select count(*) from subjects where id = ?",
                Integer.class, retainedSeed.subjectId())).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from sources where id = ?",
                Integer.class, retainedSeed.sourceId())).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from knowledge_blocks where id = ?",
                Integer.class, retainedSeed.blockId())).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from tasks where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(2);
        assertThat(appJdbc.queryForObject("select count(*) from notes where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from relations where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from parsed_documents where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from review_states where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from focus_sessions where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select count(*) from chat_activities where user_id = ?",
                Integer.class, retainedUserId)).isEqualTo(1);
        assertThat(appJdbc.queryForObject("select user_id from ai_usage_reservations where id = ?",
                UUID.class, retainedSeed.reservationId())).isEqualTo(retainedUserId);
    }

    private CascadeSeed seedUserCascadeGraph(UUID userId, String marker, OffsetDateTime ts) {
        UUID deviceId = UUID.randomUUID();
        appJdbc.update("insert into devices (id, user_id, device_id, name, platform) values (?, ?, ?, ?, 'PC')",
                deviceId, userId, "dev-" + marker + "-" + userId, "Device " + marker);
        UUID session2 = UUID.randomUUID();
        UUID session1 = UUID.randomUUID();
        UUID familyId = UUID.randomUUID();
        appJdbc.update("insert into refresh_sessions (id, user_id, device_id, rotation_family_id, token_hash, expires_at) "
                        + "values (?, ?, ?, ?, ?, ?)",
                session2, userId, deviceId, familyId, "tok2-" + userId, ts.plusDays(1));
        appJdbc.update("insert into refresh_sessions (id, user_id, device_id, rotation_family_id, token_hash, expires_at, replaced_by_session_id) "
                        + "values (?, ?, ?, ?, ?, ?, ?)",
                session1, userId, deviceId, familyId, "tok1-" + userId, ts.plusDays(1), session2);
        appJdbc.update("insert into user_avatars (user_id, content_type, image_bytes) values (?, 'image/png', ?)",
                userId, new byte[] { 1, 2, 3, 4 });
        appJdbc.update("insert into realtime_tickets (id, user_id, device_id, ticket_hash, expires_at) values (?, ?, ?, ?, ?)",
                UUID.randomUUID(), userId, deviceId, "ticket-" + userId, ts.plusMinutes(5));

        UUID subjectId = UUID.randomUUID();
        UUID assetId = UUID.randomUUID();
        UUID sourceId = UUID.randomUUID();
        UUID revision = UUID.randomUUID();
        UUID blockId = UUID.randomUUID();
        String assetObjectKey = "users/" + userId + "/assets/cascade-" + marker + ".bin";
        String parsedObjectKey = "users/" + userId + "/parsed/cascade-" + marker + ".bin";

        appJdbc.update("insert into subjects (id, user_id, name, sort_key) values (?, ?, ?, '')",
                subjectId, userId, "Subject " + marker);
        appJdbc.update("insert into assets (id, user_id, object_key, original_name, size_bytes, mime_type, upload_status) "
                        + "values (?, ?, ?, 'cascade.bin', 12, 'application/octet-stream', 'READY')",
                assetId, userId, assetObjectKey);
        appJdbc.update("insert into sources (id, user_id, type, subject_id, title, asset_id, ingestion_status, ingestion_revision) "
                        + "values (?, ?, 'FILE', ?, ?, ?, 'READY', ?)",
                sourceId, userId, subjectId, "Source " + marker, assetId, revision);
        appJdbc.update("insert into parsed_documents (id, user_id, source_id, ingestion_revision, schema_version, parser_id, "
                        + "parser_version, normalization_version, payload_sha256, size_bytes, object_key, status) "
                        + "values (?, ?, ?, ?, 1, 'parser', '1.0', 'nfkc', ?, 64, ?, 'ACCEPTED')",
                UUID.randomUUID(), userId, sourceId, revision, HASH_A, parsedObjectKey);
        appJdbc.update("insert into ingestion_jobs (id, user_id, source_id, status, ingestion_revision) "
                        + "values (?, ?, ?, 'READY', ?)",
                UUID.randomUUID(), userId, sourceId, revision);
        appJdbc.update("insert into source_chunks (id, user_id, source_id, ordinal, content, content_hash, char_start, char_end, embedding_json) "
                        + "values (?, ?, ?, 0, 'hello', ?, 0, 5, '[]')",
                UUID.randomUUID(), userId, sourceId, HASH_B);
        appJdbc.update("insert into knowledge_blocks (id, user_id, subject_id, source_id, title, content) "
                        + "values (?, ?, ?, ?, ?, 'body')",
                blockId, userId, subjectId, sourceId, "KB " + marker);
        appJdbc.update("insert into tasks (id, user_id, subject_id, title, status, sort_key) values (?, ?, ?, ?, 'TODO', '')",
                UUID.randomUUID(), userId, subjectId, "Task with subject " + marker);
        appJdbc.update("insert into tasks (id, user_id, subject_id, title, status, sort_key) values (?, ?, null, ?, 'TODO', '')",
                UUID.randomUUID(), userId, "Subjectless task " + marker);
        appJdbc.update("insert into notes (id, user_id, subject_id, source_id, note_kind, title, content_markdown, created_at, updated_at) "
                        + "values (?, ?, ?, ?, 'FILE_AI', ?, 'note body', ?, ?)",
                UUID.randomUUID(), userId, subjectId, sourceId, "Note " + marker, ts, ts);
        appJdbc.update("insert into relations (id, user_id, source_type, source_id, target_type, target_id, type) "
                        + "values (?, ?, 'SUBJECT', ?, 'KNOWLEDGE_BLOCK', ?, 'CONTAINS')",
                UUID.randomUUID(), userId, subjectId, blockId);

        UUID paramSetId = appJdbc.queryForObject("select id from review_parameter_sets limit 1", UUID.class);
        appJdbc.update("insert into review_states (id, user_id, knowledge_block_id, parameter_set_id, due_at, sync_seq) "
                        + "values (?, ?, ?, ?, ?, 1)",
                UUID.randomUUID(), userId, blockId, paramSetId, ts);
        appJdbc.update("insert into review_lifecycle_commands (id, user_id, knowledge_block_id, client_command_id, action, "
                        + "occurred_at, knowledge_block_version, base_version, content_hash, request_payload, response_payload) "
                        + "values (?, ?, ?, ?, 'LEARNING_COMPLETED', ?, 0, 0, ?, '{}', '{}')",
                UUID.randomUUID(), userId, blockId, UUID.randomUUID(), ts, HASH_A);
        appJdbc.update("insert into review_lifecycle_reviews (review_id, user_id, knowledge_block_id, selected_rating, "
                        + "selected_at, duration_seconds, knowledge_block_version, content_hash, before_state) "
                        + "values (?, ?, ?, 'GOOD', ?, 10, 0, ?, '{}')",
                UUID.randomUUID(), userId, blockId, ts, HASH_A);
        appJdbc.update("insert into review_sync_high_water (user_id, seq) values (?, 1)", userId);

        appJdbc.update("insert into focus_sessions (id, user_id, user_seq, client_session_id, task_id, started_at, ended_at, duration_seconds, completed) "
                        + "values (?, ?, 1, ?, null, ?, ?, 60, true)",
                UUID.randomUUID(), userId, UUID.randomUUID(), ts.minusSeconds(60), ts);
        appJdbc.update("insert into change_log (id, user_id, cursor, resource_type, resource_id, mutation_type, version, payload) "
                        + "values (?, ?, 1, 'SUBJECT', ?, 'CREATE', 0, '{}')",
                UUID.randomUUID(), userId, subjectId);
        appJdbc.update("insert into inbound_mutations (id, user_id, device_id, client_mutation_id, request_hash, decision, resource_type, resource_id, mutation_type) "
                        + "values (?, ?, ?, ?, ?, 'APPLIED', 'SUBJECT', ?, 'CREATE')",
                UUID.randomUUID(), userId, deviceId, UUID.randomUUID().toString(), HASH_C, subjectId);
        appJdbc.update("insert into sync_cursor_high_water (user_id, cursor) values (?, 1)", userId);

        appJdbc.update("insert into ai_credentials (id, user_id, provider, base_url, chat_model, embedding_model, api_key_ciphertext) "
                        + "values (?, ?, 'DEEPSEEK', 'https://api.deepseek.com', 'deepseek-chat', null, 'cipher')",
                UUID.randomUUID(), userId);
        appJdbc.update("insert into ai_usage_locks (scope_key, scope_type, user_id) values (?, 'USER', ?)",
                "USER:" + userId, userId);
        UUID reservationId = UUID.randomUUID();
        appJdbc.update("insert into ai_usage_reservations (id, task_id, user_id, feature, stage, provider, model, state, "
                        + "estimated_input_tokens, reserved_output_tokens, charged_tokens, request_dispatched, owner_id, lease_until) "
                        + "values (?, ?, ?, 'CHAT', 'CHAT', 'DEEPSEEK', 'deepseek-chat', 'COMPLETED', 5, 5, 9, true, ?, ?)",
                reservationId, UUID.randomUUID(), userId, UUID.randomUUID(), ts.plusMinutes(5));

        UUID conversationId = UUID.randomUUID();
        UUID userMsgId = UUID.randomUUID();
        UUID replyMsgId = UUID.randomUUID();
        UUID runId = UUID.randomUUID();
        UUID attemptId = UUID.randomUUID();
        appJdbc.update("insert into conversations (id, user_id, title, purpose, source_id) values (?, ?, 'Conv', 'READING_SESSION', ?)",
                conversationId, userId, sourceId);
        appJdbc.update("insert into messages (id, conversation_id, user_id, message_sequence, role, status, content) "
                        + "values (?, ?, ?, 1, 'USER', 'COMPLETED', 'hi')",
                userMsgId, conversationId, userId);
        appJdbc.update("insert into messages (id, conversation_id, user_id, message_sequence, role, status, content, reply_to_message_id) "
                        + "values (?, ?, ?, 2, 'ASSISTANT', 'COMPLETED', 'hello', ?)",
                replyMsgId, conversationId, userId, userMsgId);
        appJdbc.update("insert into chat_runs (id, user_id, conversation_id, request_id, request_hash, request_context_json, "
                        + "action, user_message_id, budget_task_id, status, fence_version) "
                        + "values (?, ?, ?, ?, ?, '{}', 'turn', ?, ?, 'COMPLETED', 1)",
                runId, userId, conversationId, "req-" + userId, HASH_A, userMsgId, UUID.randomUUID());
        appJdbc.update("insert into chat_attempts (id, run_id, user_id, request_id, request_hash, attempt_no, status, "
                        + "worker_instance_id, fence_version, allocated_reply_message_id, reply_message_id, public_parts_json, tool_trace_json, deadline_at) "
                        + "values (?, ?, ?, ?, ?, 1, 'COMPLETED', 'worker-1', 1, ?, ?, '[]', '[]', ?)",
                attemptId, runId, userId, "att-" + userId, HASH_B, replyMsgId, replyMsgId, ts.plusMinutes(5));
        appJdbc.update("insert into chat_activities (id, run_id, user_id, attempt_id, message_id, block_id, question_version, "
                        + "question_type, state, public_payload_json) values (?, ?, ?, ?, ?, ?, 1, 'single', 'READY', '{}')",
                UUID.randomUUID(), runId, userId, attemptId, replyMsgId, UUID.randomUUID());

        return new CascadeSeed(subjectId, sourceId, blockId, reservationId, assetObjectKey, parsedObjectKey);
    }

    private record CascadeSeed(UUID subjectId, UUID sourceId, UUID blockId, UUID reservationId,
                               String assetObjectKey, String parsedObjectKey) {
    }

    private void jdbcInsertSyntheticUser(UUID userId, String password) {
        String passwordHash = passwordEncoder.encode(password);
        appJdbc.update("insert into users (id, username, normalized_username, password_hash, status) "
                        + "values (?, ?, ?, ?, 'ACTIVE')",
                userId, "delete-test", "delete-test-" + userId, passwordHash);
    }

    private static final String HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static final String HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    private static final String HASH_C = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

    private void cleansSyntheticJobAndReconcilesLateObjectsAcrossDifferentTimeZones() {
        assertThat(TimeZone.getDefault().getID()).isEqualTo("Asia/Hong_Kong");
        DriverManagerDataSource dataSource = new DriverManagerDataSource(
                testSchemaUrl(taskOwnedPostgresUrl()), "postgres", "");
        Flyway.configure()
                .dataSource(dataSource)
                .defaultSchema(TEST_SCHEMA)
                .schemas(TEST_SCHEMA)
                .locations("classpath:db/migration")
                .load()
                .migrate();
        var sessionTimeZoneDataSource = new DelegatingDataSource(dataSource) {
            @Override
            public Connection getConnection() throws SQLException {
                Connection connection = super.getConnection();
                try (Statement statement = connection.createStatement()) {
                    statement.execute("set time zone 'America/Los_Angeles'");
                    return connection;
                } catch (SQLException exception) {
                    connection.close();
                    throw exception;
                }
            }
        };
        JdbcTemplate jdbc = new JdbcTemplate(sessionTimeZoneDataSource);
        assertThat(jdbc.queryForObject("show time zone", String.class)).isEqualTo("America/Los_Angeles");
        Instant now = Instant.parse("2026-09-25T12:00:00Z");
        UUID jobId = UUID.randomUUID();
        UUID syntheticUserId = UUID.randomUUID();
        jdbc.update("insert into account_deletion_jobs (id, user_id, status, requested_at, not_before) "
                        + "values (?, ?, 'PENDING', ?, ?)",
                jobId, syntheticUserId,
                OffsetDateTime.ofInstant(now.minusSeconds(10), ZoneOffset.UTC),
                OffsetDateTime.ofInstant(now.minusSeconds(1), ZoneOffset.UTC));
        jdbc.update("insert into account_deletion_objects (job_id, object_key) values (?, ?)",
                jobId, "synthetic/initial-object");

        List<String> deletedKeys = new ArrayList<>();
        List<Instant> observedLeaseInstants = new ArrayList<>();
        AccountDeletionCleanupService service = new AccountDeletionCleanupService(
                jdbc,
                objectKey -> {
                    deletedKeys.add(objectKey);
                    observedLeaseInstants.add(readJobInstant(jdbc, "lease_until", jobId));
                },
                List.of(),
                new DataSourceTransactionManager(dataSource),
                Clock.fixed(now, java.time.ZoneOffset.UTC));

        assertThat(service.processPending()).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "select status from account_deletion_jobs where id = ?", String.class, jobId))
                .isEqualTo("COMPLETED");
        assertThat(readObjectInstant(jdbc, jobId, "synthetic/initial-object")).isEqualTo(now);
        assertThat(readJobInstant(jdbc, "completed_at", jobId)).isEqualTo(now);
        assertThat(readJobInstant(jdbc, "next_object_scan_at", jobId))
                .isEqualTo(now.plusSeconds(24 * 60 * 60));

        jdbc.update("insert into account_deletion_objects (job_id, object_key) values (?, ?)",
                jobId, "synthetic/late-object");
        jdbc.update("update account_deletion_jobs set next_object_scan_at = ? where id = ?",
                OffsetDateTime.ofInstant(now.minusSeconds(1), ZoneOffset.UTC), jobId);

        assertThat(service.processPending()).isZero();
        assertThat(deletedKeys).containsExactlyInAnyOrder(
                "synthetic/initial-object", "synthetic/initial-object", "synthetic/late-object");
        assertThat(observedLeaseInstants).containsExactly(
                now.plusSeconds(30 * 60), now.plusSeconds(30 * 60), now.plusSeconds(30 * 60));
        assertThat(readJobInstant(jdbc, "next_object_scan_at", jobId))
                .isEqualTo(now.plusSeconds(24 * 60 * 60));
        assertThat(readJobInstant(jdbc, "lease_until", jobId)).isNull();
    }

    private Instant readJobInstant(JdbcTemplate jdbc, String column, UUID jobId) {
        return jdbc.queryForObject("select " + column + " from account_deletion_jobs where id = ?",
                (resultSet, rowNum) -> {
                    OffsetDateTime value = resultSet.getObject(1, OffsetDateTime.class);
                    return value == null ? null : value.toInstant();
                }, jobId);
    }

    private Instant readObjectInstant(JdbcTemplate jdbc, UUID jobId, String objectKey) {
        return jdbc.queryForObject(
                "select deleted_at from account_deletion_objects where job_id = ? and object_key = ?",
                (resultSet, rowNum) -> resultSet.getObject(1, OffsetDateTime.class).toInstant(), jobId, objectKey);
    }

    private Instant roundTripOffset(JdbcTemplate jdbc, OffsetDateTime value) {
        return jdbc.queryForObject("select ?::timestamp with time zone",
                (resultSet, rowNum) -> resultSet.getObject(1, OffsetDateTime.class).toInstant(), value);
    }
}
