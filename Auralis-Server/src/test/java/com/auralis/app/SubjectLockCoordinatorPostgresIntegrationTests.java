package com.auralis.app;

import com.auralis.app.identity.IdentityService;
import com.auralis.app.subject.SubjectLockCoordinator;
import com.auralis.app.knowledge.KnowledgeBlockContentHash;
import com.auralis.app.review.ReviewAction;
import com.auralis.app.review.ReviewCardState;
import com.auralis.app.review.ReviewDtos;
import com.auralis.app.review.ReviewRating;
import com.auralis.app.review.ReviewService;
import com.auralis.app.shared.error.DomainException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;

/**
 * PostgreSQL/Hibernate evidence for the Subject-first canonical lock protocol.
 * This is opt-in because it requires Docker and a real row-locking database.
 */
@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("postgres-it")
@EnabledIfSystemProperty(named = "auralis.postgres.it", matches = "true")
@Testcontainers
class SubjectLockCoordinatorPostgresIntegrationTests {

    private static final String POSTGRES_IMAGE = "pgvector/pgvector:0.8.6-pg17-bookworm";

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse(POSTGRES_IMAGE).asCompatibleSubstituteFor("postgres"));

    @DynamicPropertySource
    static void databaseProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private IdentityService identityService;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private ReviewService reviewService;
    @MockitoSpyBean private SubjectLockCoordinator coordinator;

    @Test
    void oppositeRequestDirectionsSerializeAfterCanonicalSubjectRowLocks() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID firstSubjectId = UUID.fromString("00000000-0000-0000-0000-000000000001");
        UUID secondSubjectId = UUID.fromString("00000000-0000-0000-0000-000000000002");
        insertUser(userId);
        insertSubject(userId, firstSubjectId, "First");
        insertSubject(userId, secondSubjectId, "Second");

        CountDownLatch secondLockAttempted = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        AtomicInteger calls = new AtomicInteger();
        doAnswer(invocation -> {
            if (calls.incrementAndGet() == 2) {
                secondLockAttempted.countDown();
            }
            return invocation.callRealMethod();
        }).when(coordinator).lockSubjects(eq(userId), anyList());

        TransactionTemplate template = new TransactionTemplate(transactionManager);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<?> first = executor.submit(() -> template.executeWithoutResult(status -> {
                coordinator.lockSubjects(userId, List.of(secondSubjectId, firstSubjectId));
                await(releaseFirst);
            }));
            Future<?> second = executor.submit(() -> template.executeWithoutResult(status ->
                    coordinator.lockSubjects(userId, List.of(firstSubjectId, secondSubjectId))));

            assertThat(secondLockAttempted.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(second.isDone()).as("opposite direction must wait on canonical first Subject").isFalse();
            releaseFirst.countDown();
            first.get(5, TimeUnit.SECONDS);
            second.get(5, TimeUnit.SECONDS);
        } finally {
            releaseFirst.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void concurrentFirstReviewsSerializeOnPostgres() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID subjectId = UUID.randomUUID();
        UUID blockId = UUID.randomUUID();
        String content = "PostgreSQL FSRS lock body";
        String contentHash = KnowledgeBlockContentHash.sha256(content);
        insertUser(userId);
        insertSubject(userId, subjectId, "FSRS first review subject");
        jdbcTemplate.update("insert into knowledge_blocks (id, user_id, subject_id, title, content) "
                        + "values (?, ?, ?, ?, ?)",
                blockId, userId, subjectId, "FSRS first review block", content);
        assertThat(jdbcTemplate.queryForObject(
                "select count(*) from review_states where user_id = ? and knowledge_block_id = ?",
                Long.class, userId, blockId)).isZero();

        CountDownLatch firstCompletedAndHoldsParentLock = new CountDownLatch(1);
        CountDownLatch secondWillAttempt = new CountDownLatch(1);
        CountDownLatch releaseFirst = new CountDownLatch(1);
        AtomicReference<Integer> firstBackendPid = new AtomicReference<>();
        AtomicReference<Integer> secondBackendPid = new AtomicReference<>();
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            TransactionTemplate template = new TransactionTemplate(transactionManager);
            Future<ReviewDtos.RecordResponse> first = executor.submit(() -> template.execute(status -> {
                ReviewDtos.RecordResponse response = reviewService.recordReview(userId,
                        new ReviewDtos.RecordRequest(UUID.randomUUID(), blockId, ReviewAction.REVIEW,
                                ReviewRating.GOOD, null, null, 10, contentHash));
                firstBackendPid.set(jdbcTemplate.queryForObject("select pg_backend_pid()", Integer.class));
                firstCompletedAndHoldsParentLock.countDown();
                await(releaseFirst);
                return response;
            }));

            assertThat(firstCompletedAndHoldsParentLock.await(5, TimeUnit.SECONDS)).isTrue();
            Future<ReviewDtos.RecordResponse> second = executor.submit(() -> template.execute(status -> {
                secondBackendPid.set(jdbcTemplate.queryForObject("select pg_backend_pid()", Integer.class));
                secondWillAttempt.countDown();
                return reviewService.recordReview(userId,
                        new ReviewDtos.RecordRequest(UUID.randomUUID(), blockId, ReviewAction.REVIEW,
                                ReviewRating.EASY, null, null, 8, contentHash));
            }));

            assertThat(secondWillAttempt.await(5, TimeUnit.SECONDS)).isTrue();
            awaitPostgresLockWait(firstBackendPid.get(), secondBackendPid.get(), second);
            assertThat(second.isDone()).as("second review command must wait for the KB parent lock").isFalse();
            releaseFirst.countDown();
            ReviewDtos.RecordResponse firstRes = first.get(5, TimeUnit.SECONDS);
            ReviewDtos.RecordResponse secondRes = second.get(5, TimeUnit.SECONDS);
            assertThat(firstRes.state().reps()).isEqualTo(1);
            assertThat(secondRes.state().reps()).isEqualTo(2);
            assertThat(secondRes.state().state()).isEqualTo(ReviewCardState.REVIEW);
            assertThat(jdbcTemplate.queryForObject(
                    "select count(*) from review_states where user_id = ? and knowledge_block_id = ?",
                    Long.class, userId, blockId)).isEqualTo(1L);
            assertThat(jdbcTemplate.queryForObject(
                    "select count(*) from review_events where user_id = ? and knowledge_block_id = ?",
                    Long.class, userId, blockId)).isEqualTo(2L);
        } finally {
            releaseFirst.countDown();
            executor.shutdownNow();
            assertThat(executor.awaitTermination(5, TimeUnit.SECONDS))
                    .as("PostgreSQL review lock workers must terminate")
                    .isTrue();
        }
    }

    @Test
    void recordReviewRejectsKnowledgeBlockMovedAfterInitialSubjectRead() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID oldSubjectId = UUID.randomUUID();
        UUID newSubjectId = UUID.randomUUID();
        UUID blockId = UUID.randomUUID();
        String content = "Review move-race content";
        String contentHash = KnowledgeBlockContentHash.sha256(content);
        insertUser(userId);
        insertSubject(userId, oldSubjectId, "Move-race old subject");
        insertSubject(userId, newSubjectId, "Move-race new subject");
        jdbcTemplate.update("insert into knowledge_blocks (id, user_id, subject_id, title, content) "
                        + "values (?, ?, ?, ?, ?)",
                blockId, userId, oldSubjectId, "Move-race block", content);

        AtomicBoolean movedAfterSubjectRead = new AtomicBoolean();
        ExecutorService mover = Executors.newSingleThreadExecutor();
        TransactionTemplate moveTransaction = new TransactionTemplate(transactionManager);
        try {
            doAnswer(invocation -> {
                if (movedAfterSubjectRead.compareAndSet(false, true)) {
                    Future<?> move = mover.submit(() -> moveTransaction.executeWithoutResult(status -> {
                        int updated = jdbcTemplate.update(
                                "update knowledge_blocks set subject_id = ?, version = version + 1 "
                                        + "where id = ? and user_id = ?",
                                newSubjectId, blockId, userId);
                        assertThat(updated).isEqualTo(1);
                    }));
                    move.get(5, TimeUnit.SECONDS);
                }
                return invocation.callRealMethod();
            }).when(coordinator).lockSubjects(eq(userId), anyList());

            DomainException failure = null;
            try {
                reviewService.recordReview(userId,
                        new ReviewDtos.RecordRequest(UUID.randomUUID(), blockId, ReviewAction.REVIEW,
                                ReviewRating.GOOD, null, null, 5, contentHash));
            } catch (DomainException exception) {
                failure = exception;
            }

            assertThat(movedAfterSubjectRead).isTrue();
            assertThat(jdbcTemplate.queryForObject(
                    "select count(*) from review_states where user_id = ? and knowledge_block_id = ?",
                    Long.class, userId, blockId)).isZero();
            assertThat(jdbcTemplate.queryForObject(
                    "select count(*) from review_events where user_id = ? and knowledge_block_id = ?",
                    Long.class, userId, blockId)).isZero();
            assertThat(failure).isNotNull();
            assertThat(failure.code()).isEqualTo("RESOURCE_VERSION_CONFLICT");
        } finally {
            mover.shutdownNow();
            assertThat(mover.awaitTermination(5, TimeUnit.SECONDS))
                    .as("KnowledgeBlock move worker must terminate")
                    .isTrue();
        }
    }

    @Test
    void schedulingUserLockDoesNotDeadlockWithConcurrentReviewInsertFkCheckOnPostgres() throws Exception {
        UUID userId = UUID.randomUUID();
        UUID subjectId = UUID.randomUUID();
        UUID blockId = UUID.randomUUID();
        String content = "PG17 user-lock FK non-deadlock body";
        String contentHash = KnowledgeBlockContentHash.sha256(content);
        insertUser(userId);
        insertSubject(userId, subjectId, "Deadlock Check Subject");
        jdbcTemplate.update("insert into knowledge_blocks (id, user_id, subject_id, title, content) values (?, ?, ?, ?, ?)",
                blockId, userId, subjectId, "Deadlock Check KB", content);

        CountDownLatch txBHasSubjectLock = new CountDownLatch(1);
        CountDownLatch releaseTxB = new CountDownLatch(1);
        doAnswer(invocation -> {
            Object result = invocation.callRealMethod();
            if (txBHasSubjectLock.getCount() > 0) {
                txBHasSubjectLock.countDown();
                await(releaseTxB);
            }
            return result;
        }).when(coordinator).lockSubjects(eq(userId), eq(List.of(subjectId)));

        TransactionTemplate template = new TransactionTemplate(transactionManager);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Throwable> txB = executor.submit(() -> {
                try {
                    reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                            UUID.randomUUID(), blockId, ReviewAction.REVIEW, ReviewRating.GOOD,
                            null, null, 5, contentHash));
                    return null;
                } catch (Throwable error) {
                    return error;
                }
            });

            assertThat(txBHasSubjectLock.await(5, TimeUnit.SECONDS)).isTrue();

            CountDownLatch txAHasUserLock = new CountDownLatch(1);
            Future<Throwable> txA = executor.submit(() -> {
                try {
                    template.executeWithoutResult(status -> {
                        identityService.lockUserForScheduling(userId);
                        txAHasUserLock.countDown();
                        coordinator.lockSubjects(userId, List.of(subjectId));
                    });
                    return null;
                } catch (Throwable error) {
                    txAHasUserLock.countDown();
                    return error;
                }
            });

            assertThat(txAHasUserLock.await(5, TimeUnit.SECONDS)).isTrue();
            releaseTxB.countDown();

            assertThat(txB.get(10, TimeUnit.SECONDS)).isNull();
            assertThat(txA.get(10, TimeUnit.SECONDS)).isNull();
        } finally {
            releaseTxB.countDown();
            executor.shutdownNow();
        }
    }

    private void awaitPostgresLockWait(Integer blockerPid, Integer backendPid, Future<?> operation) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline && !operation.isDone()) {
            Boolean blockedByFirst = jdbcTemplate.queryForObject(
                    "select ? = any(pg_blocking_pids(?))", Boolean.class, blockerPid, backendPid);
            if (Boolean.TRUE.equals(blockedByFirst)) {
                return;
            }
            try {
                Thread.sleep(10);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new AssertionError(interrupted);
            }
        }
        throw new AssertionError("second lifecycle transaction was not blocked by the first transaction");
    }

    private void insertUser(UUID userId) {
        jdbcTemplate.update(
                "insert into users (id, username, normalized_username, password_hash, status) "
                        + "values (?, ?, ?, ?, 'ACTIVE')",
                userId, "lock-it-" + userId, ("lock-it-" + userId).toUpperCase(), "integration-test");
    }

    private void insertSubject(UUID userId, UUID subjectId, String name) {
        jdbcTemplate.update(
                "insert into subjects (id, user_id, name, sort_key) values (?, ?, ?, '')",
                subjectId, userId, name);
    }

    private void await(CountDownLatch latch) {
        try {
            if (!latch.await(5, TimeUnit.SECONDS)) {
                throw new AssertionError("first transaction did not receive release signal");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new AssertionError(interrupted);
        }
    }
}
