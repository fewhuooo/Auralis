package com.auralis.app;

import com.auralis.app.identity.AccountDeletionCleanupService;
import com.auralis.app.identity.AccountDeletionObjectStoragePort;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class AccountDeletionCleanupServiceTests {

    private static final Instant NOW = Instant.parse("2026-10-20T12:00:00.123456Z");

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @BeforeEach
    void cleanDeletionTables() {
        jdbcTemplate.update("delete from account_deletion_objects");
        jdbcTemplate.update("delete from account_deletion_jobs");
    }

    @Test
    void failingOlderJobDoesNotStarveNewerPendingJobsAndPendingRunsBeforeFailedRetry() {
        UUID failingUserId = insertDisabledUser("fail");
        UUID healthyUserId = insertDisabledUser("ok");
        UUID failingJobId = insertDeletionJob(failingUserId, "PENDING", NOW.minusSeconds(120), null);
        UUID healthyJobId = insertDeletionJob(healthyUserId, "PENDING", NOW.minusSeconds(60), null);
        jdbcTemplate.update("insert into account_deletion_objects (job_id, object_key) values (?, ?)",
                failingJobId, "obj/fail");
        jdbcTemplate.update("insert into account_deletion_objects (job_id, object_key) values (?, ?)",
                healthyJobId, "obj/ok");

        List<String> attempts = new CopyOnWriteArrayList<>();
        AccountDeletionObjectStoragePort storage = objectKey -> {
            attempts.add(objectKey);
            if (objectKey.contains("fail")) {
                throw new IllegalStateException("Transient storage error");
            }
        };
        AccountDeletionCleanupService service = new AccountDeletionCleanupService(
                jdbcTemplate, storage, List.of(), transactionManager, Clock.fixed(NOW, ZoneOffset.UTC));

        int completedFirstSweep = service.processPending();

        assertThat(completedFirstSweep).isEqualTo(1);
        assertThat(attempts).containsExactly("obj/fail", "obj/ok");
        assertThat(jdbcTemplate.queryForObject(
                "select status from account_deletion_jobs where id = ?", String.class, failingJobId))
                .isEqualTo("FAILED");
        assertThat(jdbcTemplate.queryForObject(
                "select status from account_deletion_jobs where id = ?", String.class, healthyJobId))
                .isEqualTo("COMPLETED");
        assertThat(jdbcTemplate.queryForObject(
                "select count(*) from users where id = ?", Integer.class, healthyUserId))
                .isZero();

        UUID thirdUserId = insertDisabledUser("third");
        UUID thirdJobId = insertDeletionJob(thirdUserId, "PENDING", NOW.minusSeconds(10), null);
        jdbcTemplate.update("insert into account_deletion_objects (job_id, object_key) values (?, ?)",
                thirdJobId, "obj/third");
        attempts.clear();

        int completedSecondSweep = service.processPending();

        assertThat(completedSecondSweep).isEqualTo(1);
        assertThat(attempts).containsExactly("obj/third", "obj/fail");
        assertThat(jdbcTemplate.queryForObject(
                "select status from account_deletion_jobs where id = ?", String.class, thirdJobId))
                .isEqualTo("COMPLETED");
    }

    @Test
    void staleWorkerCatchDoesNotOverwriteReclaimedLeaseOrCompletedStatus() {
        UUID userA = insertDisabledUser("reclaimed");
        UUID jobId = insertDeletionJob(userA, "PENDING", NOW.minusSeconds(60), null);
        jdbcTemplate.update("insert into account_deletion_objects (job_id, object_key) values (?, ?)",
                jobId, "obj/stale-catch");

        OffsetDateTime worker2Lease = OffsetDateTime.ofInstant(NOW.plusSeconds(3600), ZoneOffset.UTC);
        AccountDeletionObjectStoragePort storage = objectKey -> {
            jdbcTemplate.update(
                    "update account_deletion_jobs set status = 'CLEANING', lease_until = ? where id = ?",
                    worker2Lease, jobId);
            throw new IllegalStateException("Worker 1 failed after lease takeover");
        };
        AccountDeletionCleanupService service = new AccountDeletionCleanupService(
                jdbcTemplate, storage, List.of(), transactionManager, Clock.fixed(NOW, ZoneOffset.UTC));

        int completed = service.processPending();

        assertThat(completed).isZero();
        var row = jdbcTemplate.queryForMap(
                "select status, lease_until, last_error from account_deletion_jobs where id = ?", jobId);
        assertThat(row.get("status")).isEqualTo("CLEANING");
        assertThat(row.get("last_error")).isNull();
        assertThat(row.get("lease_until")).isNotNull();
    }

    @Test
    void staleWorkerCannotFinalizeOrDeleteUserAfterLeaseTakeover() {
        UUID userId = insertDisabledUser("finalize-fenced");
        UUID jobId = insertDeletionJob(userId, "PENDING", NOW.minusSeconds(60), null);
        jdbcTemplate.update("insert into account_deletion_objects (job_id, object_key) values (?, ?)",
                jobId, "obj/finalize");

        OffsetDateTime worker2Lease = OffsetDateTime.ofInstant(NOW.plusSeconds(3600), ZoneOffset.UTC);
        AccountDeletionObjectStoragePort storage = objectKey -> {
            jdbcTemplate.update(
                    "update account_deletion_jobs set status = 'CLEANING', lease_until = ? where id = ?",
                    worker2Lease, jobId);
        };
        AccountDeletionCleanupService service = new AccountDeletionCleanupService(
                jdbcTemplate, storage, List.of(), transactionManager, Clock.fixed(NOW, ZoneOffset.UTC));

        int completed = service.processPending();

        assertThat(completed).isZero();
        assertThat(jdbcTemplate.queryForObject("select count(*) from users where id = ?", Integer.class, userId))
                .isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject(
                "select status from account_deletion_jobs where id = ?", String.class, jobId))
                .isEqualTo("CLEANING");
    }

    private UUID insertDisabledUser(String prefix) {
        UUID userId = UUID.randomUUID();
        String suffix = userId.toString().substring(0, 8);
        String username = prefix + "_" + suffix;
        jdbcTemplate.update(
                "insert into users (id, username, normalized_username, password_hash, status) "
                        + "values (?, ?, ?, ?, 'DISABLED')",
                userId, username, username.toLowerCase(), "{bcrypt}unused");
        return userId;
    }

    private UUID insertDeletionJob(UUID userId, String status, Instant requestedAt, OffsetDateTime leaseUntil) {
        UUID jobId = UUID.randomUUID();
        OffsetDateTime ts = OffsetDateTime.ofInstant(requestedAt, ZoneOffset.UTC);
        jdbcTemplate.update(
                "insert into account_deletion_jobs (id, user_id, status, requested_at, not_before, lease_until) "
                        + "values (?, ?, ?, ?, ?, ?)",
                jobId, userId, status, ts, ts, leaseUntil);
        return jobId;
    }
}
