package com.auralis.app.identity;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Retries object cleanup before permanently removing a disabled account. */
@Service
public class AccountDeletionCleanupService {

    private static final Logger log = LoggerFactory.getLogger(AccountDeletionCleanupService.class);
    private static final int OBJECT_PAGE_SIZE = 100;
    private static final int MAX_RECONCILIATION_PAGES_PER_RUN = 20;
    private static final long RECONCILIATION_INTERVAL_SECONDS = 24 * 60 * 60;
    private static final long RECONCILIATION_RETRY_SECONDS = 5 * 60;
    private final JdbcTemplate jdbcTemplate;
    private final AccountDeletionObjectStoragePort objectStorage;
    private final List<AccountDeletionObjectKeyProvider> objectKeyProviders;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    private record ClaimedJob(UUID id, OffsetDateTime leaseUntil) {
    }

    private record FinalizeCandidate(UUID userId, String status, Instant notBefore, OffsetDateTime leaseUntil) {
    }

    public AccountDeletionCleanupService(
            JdbcTemplate jdbcTemplate,
            AccountDeletionObjectStoragePort objectStorage,
            List<AccountDeletionObjectKeyProvider> objectKeyProviders,
            PlatformTransactionManager transactionManager,
            Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectStorage = objectStorage;
        this.objectKeyProviders = objectKeyProviders == null ? List.of() : List.copyOf(objectKeyProviders);
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    @Scheduled(
            fixedDelayString = "${auralis.identity.account-deletion-delay-millis:60000}",
            initialDelayString = "${auralis.identity.account-deletion-initial-delay-millis:60000}")
    public void scheduledCleanup() {
        processPending();
    }

    public int processPending() {
        int completed = 0;
        Set<UUID> skippedInRun = new HashSet<>();
        for (int attempts = 0; attempts < 20; attempts++) {
            ClaimedJob claimed = claimNext(skippedInRun);
            if (claimed == null) {
                break;
            }
            if (processClaimed(claimed)) {
                completed++;
            } else {
                skippedInRun.add(claimed.id());
            }
        }
        reconcileCompletedObjects();
        return completed;
    }

    private ClaimedJob claimNext(Set<UUID> excludedIds) {
        return transactionTemplate.execute(status -> {
            Instant now = clock.instant();
            OffsetDateTime nowUtc = toUtcOffsetDateTime(now);
            List<Object> params = new ArrayList<>();
            params.add(nowUtc);
            params.add(nowUtc);
            StringBuilder sql = new StringBuilder(
                    "select id from account_deletion_jobs where not_before <= ? and "
                            + "(status in ('PENDING', 'FAILED') or (status = 'CLEANING' and lease_until < ?)) ");
            if (!excludedIds.isEmpty()) {
                sql.append("and id not in (")
                        .append(String.join(",", Collections.nCopies(excludedIds.size(), "?")))
                        .append(") ");
                params.addAll(excludedIds);
            }
            sql.append("order by case when status = 'FAILED' then 1 else 0 end, requested_at limit 1 for update");
            UUID jobId = jdbcTemplate.query(
                    sql.toString(),
                    resultSet -> resultSet.next() ? resultSet.getObject("id", UUID.class) : null,
                    params.toArray());
            if (jobId == null) {
                return null;
            }
            OffsetDateTime leaseUntil = toUtcOffsetDateTime(now.plusSeconds(30 * 60));
            jdbcTemplate.update(
                    "update account_deletion_jobs set status = 'CLEANING', lease_until = ?, last_error = null where id = ?",
                    leaseUntil, jobId);
            return new ClaimedJob(jobId, leaseUntil);
        });
    }

    private boolean processClaimed(ClaimedJob claimed) {
        UUID jobId = claimed.id();
        try {
            while (true) {
                List<String> objectKeys = jdbcTemplate.query(
                        "select object_key from account_deletion_objects where job_id = ? and deleted_at is null "
                                + "order by object_key limit ?",
                        (resultSet, rowNum) -> resultSet.getString("object_key"), jobId, OBJECT_PAGE_SIZE);
                if (objectKeys.isEmpty()) {
                    break;
                }
                for (String objectKey : objectKeys) {
                    objectStorage.deleteObject(objectKey);
                    jdbcTemplate.update(
                            "update account_deletion_objects set deleted_at = ? where job_id = ? and object_key = ? and deleted_at is null",
                            toUtcOffsetDateTime(clock.instant()), jobId, objectKey);
                }
            }
            Boolean completed = transactionTemplate.execute(status -> finalizeDeletion(claimed));
            return Boolean.TRUE.equals(completed);
        } catch (RuntimeException exception) {
            jdbcTemplate.update(
                    "update account_deletion_jobs set status = 'FAILED', last_error = 'CLEANUP_FAILED', lease_until = null "
                            + "where id = ? and status = 'CLEANING' and lease_until = ?",
                    jobId, claimed.leaseUntil());
            log.warn("ACCOUNT_DELETION_CLEANUP_FAILED jobId={} errorType={}",
                    jobId, exception.getClass().getSimpleName());
            return false;
        }
    }

    private boolean finalizeDeletion(ClaimedJob claimed) {
        UUID jobId = claimed.id();
        FinalizeCandidate job = jdbcTemplate.query(
                "select user_id, status, not_before, lease_until from account_deletion_jobs where id = ? for update",
                resultSet -> resultSet.next()
                        ? new FinalizeCandidate(
                                resultSet.getObject("user_id", UUID.class),
                                resultSet.getString("status"),
                                resultSet.getTimestamp("not_before").toInstant(),
                                resultSet.getObject("lease_until", OffsetDateTime.class))
                        : null,
                jobId);
        if (job == null || !"CLEANING".equals(job.status()) || !hasMatchingLease(job.leaseUntil(), claimed.leaseUntil())
                || job.notBefore().isAfter(clock.instant())) {
            return false;
        }
        UUID userId = job.userId();
        UUID lockedUser = jdbcTemplate.query(
                "select id from users where id = ? and status = 'DISABLED' for update",
                resultSet -> resultSet.next() ? resultSet.getObject("id", UUID.class) : null,
                userId);
        if (lockedUser == null) {
            int updated = jdbcTemplate.update(
                    "update account_deletion_jobs set status = 'COMPLETED', completed_at = ?, lease_until = null, next_object_scan_at = ? "
                            + "where id = ? and status = 'CLEANING' and lease_until = ?",
                    toUtcOffsetDateTime(clock.instant()),
                    toUtcOffsetDateTime(clock.instant().plusSeconds(RECONCILIATION_INTERVAL_SECONDS)),
                    jobId,
                    claimed.leaseUntil());
            return updated == 1;
        }

        recordPendingObjectKeys(jdbcTemplate, objectKeyProviders, jobId, userId, OBJECT_PAGE_SIZE);
        Integer pendingObjects = jdbcTemplate.queryForObject(
                "select count(*) from account_deletion_objects where job_id = ? and deleted_at is null",
                Integer.class, jobId);
        if (pendingObjects != null && pendingObjects > 0) {
            jdbcTemplate.update(
                    "update account_deletion_jobs set status = 'PENDING', lease_until = null "
                            + "where id = ? and status = 'CLEANING' and lease_until = ?",
                    jobId, claimed.leaseUntil());
            return false;
        }

        jdbcTemplate.update("update refresh_sessions set replaced_by_session_id = null where user_id = ?", userId);
        int deleted = jdbcTemplate.update("delete from users where id = ? and status = 'DISABLED'", userId);
        if (deleted != 1) {
            throw new IllegalStateException("Disabled account was not removed");
        }
        int updated = jdbcTemplate.update(
                "update account_deletion_jobs set status = 'COMPLETED', completed_at = ?, last_error = null, lease_until = null, next_object_scan_at = ? "
                        + "where id = ? and status = 'CLEANING' and lease_until = ?",
                toUtcOffsetDateTime(clock.instant()),
                toUtcOffsetDateTime(clock.instant().plusSeconds(RECONCILIATION_INTERVAL_SECONDS)),
                jobId,
                claimed.leaseUntil());
        if (updated != 1) {
            throw new IllegalStateException("Account deletion lease lost during completion");
        }
        return true;
    }

    private static boolean hasMatchingLease(OffsetDateTime actual, OffsetDateTime expected) {
        return actual != null
                && expected != null
                && actual.toInstant().truncatedTo(ChronoUnit.MICROS).equals(expected.toInstant());
    }

    static void recordPendingObjectKeys(
            JdbcTemplate jdbcTemplate,
            List<AccountDeletionObjectKeyProvider> providers,
            UUID jobId,
            UUID userId,
            int pageSize) {
        for (AccountDeletionObjectKeyProvider provider : providers) {
            String lastKey = "";
            while (true) {
                List<String> currentKeys = provider.listObjectKeysAfter(userId, lastKey, pageSize);
                if (currentKeys.isEmpty()) {
                    break;
                }
                for (String objectKey : currentKeys) {
                    jdbcTemplate.update("insert into account_deletion_objects (job_id, object_key) "
                                    + "select ?, ? where not exists (select 1 from account_deletion_objects where job_id = ? and object_key = ?)",
                            jobId, objectKey, jobId, objectKey);
                }
                lastKey = currentKeys.getLast();
                if (currentKeys.size() < pageSize) {
                    break;
                }
            }
        }
    }

    private void reconcileCompletedObjects() {
        Set<UUID> skippedInRun = new HashSet<>();
        for (int attempts = 0; attempts < 20; attempts++) {
            ClaimedJob claimed = claimCompletedReconciliation(skippedInRun);
            if (claimed == null) {
                return;
            }
            UUID jobId = claimed.id();
            try {
                String afterKey = jdbcTemplate.query(
                        "select object_scan_after_key from account_deletion_jobs where id = ?",
                        resultSet -> resultSet.next() ? resultSet.getString(1) : null, jobId);
                String lastKey = afterKey;
                int pages = 0;
                boolean more = false;
                while (pages < MAX_RECONCILIATION_PAGES_PER_RUN) {
                    List<String> keys = nextObjectKeys(jobId, lastKey);
                    if (keys.isEmpty()) {
                        more = false;
                        break;
                    }
                    for (String key : keys) {
                        objectStorage.deleteObject(key);
                    }
                    lastKey = keys.get(keys.size() - 1);
                    pages++;
                    more = keys.size() == OBJECT_PAGE_SIZE;
                    if (!more) {
                        break;
                    }
                }
                Instant now = clock.instant();
                Instant nextScan = more ? now.plusSeconds(60) : now.plusSeconds(RECONCILIATION_INTERVAL_SECONDS);
                jdbcTemplate.update("update account_deletion_jobs set object_scan_after_key = ?, next_object_scan_at = ?, "
                                + "lease_until = null, last_error = null where id = ? and status = 'COMPLETED' and lease_until = ?",
                        more ? lastKey : null, toUtcOffsetDateTime(nextScan), jobId, claimed.leaseUntil());
                log.info("ACCOUNT_DELETION_OBJECT_RECONCILED jobId={} pages={} hasMore={}", jobId, pages, more);
            } catch (RuntimeException exception) {
                skippedInRun.add(jobId);
                jdbcTemplate.update("update account_deletion_jobs set next_object_scan_at = ?, lease_until = null, "
                                + "last_error = 'OBJECT_RECONCILE_FAILED' where id = ? and status = 'COMPLETED' and lease_until = ?",
                        toUtcOffsetDateTime(clock.instant().plusSeconds(RECONCILIATION_RETRY_SECONDS)),
                        jobId, claimed.leaseUntil());
                log.warn("ACCOUNT_DELETION_OBJECT_RECONCILIATION_FAILED jobId={} errorType={}",
                        jobId, exception.getClass().getSimpleName());
            }
        }
    }

    private ClaimedJob claimCompletedReconciliation(Set<UUID> excludedIds) {
        return transactionTemplate.execute(status -> {
            Instant now = clock.instant();
            OffsetDateTime nowUtc = toUtcOffsetDateTime(now);
            List<Object> params = new ArrayList<>();
            params.add(nowUtc);
            params.add(nowUtc);
            StringBuilder sql = new StringBuilder(
                    "select id from account_deletion_jobs where status = 'COMPLETED' and next_object_scan_at <= ? "
                            + "and (lease_until is null or lease_until < ?) ");
            if (!excludedIds.isEmpty()) {
                sql.append("and id not in (")
                        .append(String.join(",", Collections.nCopies(excludedIds.size(), "?")))
                        .append(") ");
                params.addAll(excludedIds);
            }
            sql.append("order by next_object_scan_at limit 1 for update");
            UUID jobId = jdbcTemplate.query(
                    sql.toString(),
                    resultSet -> resultSet.next() ? resultSet.getObject("id", UUID.class) : null,
                    params.toArray());
            if (jobId == null) {
                return null;
            }
            OffsetDateTime leaseUntil = toUtcOffsetDateTime(now.plusSeconds(30 * 60));
            jdbcTemplate.update("update account_deletion_jobs set lease_until = ? where id = ?",
                    leaseUntil, jobId);
            return new ClaimedJob(jobId, leaseUntil);
        });
    }

    private List<String> nextObjectKeys(UUID jobId, String afterKey) {
        if (afterKey == null) {
            return jdbcTemplate.query("select object_key from account_deletion_objects where job_id = ? "
                            + "order by object_key limit ?",
                    (resultSet, rowNum) -> resultSet.getString("object_key"), jobId, OBJECT_PAGE_SIZE);
        }
        return jdbcTemplate.query("select object_key from account_deletion_objects where job_id = ? and object_key > ? "
                        + "order by object_key limit ?",
                (resultSet, rowNum) -> resultSet.getString("object_key"), jobId, afterKey, OBJECT_PAGE_SIZE);
    }

    private static OffsetDateTime toUtcOffsetDateTime(Instant instant) {
        return OffsetDateTime.ofInstant(instant.truncatedTo(ChronoUnit.MICROS), ZoneOffset.UTC);
    }
}
