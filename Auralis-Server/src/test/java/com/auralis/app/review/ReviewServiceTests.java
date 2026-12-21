package com.auralis.app.review;

import com.auralis.app.AuralisApplication;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.knowledge.KnowledgeBlockCommand;
import com.auralis.app.knowledge.KnowledgeBlockContentHash;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.support.AuthTestAccounts;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.lang.reflect.Method;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class ReviewServiceTests {

    @Autowired private IdentityService identityService;
    @Autowired private SubjectService subjectService;
    @Autowired private KnowledgeBlockService knowledgeBlockService;
    @Autowired private ReviewService reviewService;

    @Test
    void recordsReviewsHandlesIdempotencyUndoArchiveReopenAndContentHashConflict() {
        UUID userId = registerUser("fsrs-core");
        var subject = subjectService.create(userId, new SubjectCommand("Math", null, null, "001"));
        var block = knowledgeBlockService.create(userId,
                new KnowledgeBlockCommand(subject.id(), null, "Limit", "Epsilon-delta definition"));
        String hash = KnowledgeBlockContentHash.sha256(block.content());
        Instant t1 = Instant.now().minus(5, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MICROS);
        LocalDate d1 = t1.atOffset(ZoneOffset.UTC).toLocalDate();

        UUID event1Id = UUID.randomUUID();
        var req1 = new ReviewDtos.RecordRequest(
                event1Id, block.id(), ReviewAction.REVIEW, ReviewRating.GOOD, t1, d1, 12, hash);
        var res1 = reviewService.recordReview(userId, req1);
        assertThat(res1.state().state()).isEqualTo(ReviewCardState.REVIEW);
        assertThat(res1.state().reps()).isEqualTo(1);
        assertThat(res1.state().lastEventId()).isEqualTo(res1.event().id());
        assertThat(res1.event().scheduledDays()).isEqualTo(2);

        // Exact idempotent replay returns frozen response.
        assertThat(reviewService.recordReview(userId, req1)).isEqualTo(res1);

        // Reusing clientEventId with different payload is rejected.
        assertThatThrownBy(() -> reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                event1Id, block.id(), ReviewAction.REVIEW, ReviewRating.EASY, t1, d1, 12, hash)))
                .isInstanceOf(DomainException.class)
                .hasFieldOrPropertyWithValue("code", "MUTATION_REJECTED");

        // Stale contentHash fails with RESOURCE_VERSION_CONFLICT.
        assertThatThrownBy(() -> reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                UUID.randomUUID(), block.id(), ReviewAction.REVIEW, ReviewRating.GOOD, t1.plusSeconds(60), d1, 5, "0".repeat(64))))
                .isInstanceOf(DomainException.class)
                .hasFieldOrPropertyWithValue("code", "RESOURCE_VERSION_CONFLICT");

        // Undo first review resets state back to NEW and is idempotent on replay.
        UUID undo1Id = UUID.randomUUID();
        var undoReq = new ReviewDtos.UndoRequest(undo1Id, block.id(), event1Id);
        var undoRes = reviewService.undoReview(userId, undoReq);
        assertThat(undoRes.state().state()).isEqualTo(ReviewCardState.NEW);
        assertThat(undoRes.state().reps()).isZero();
        assertThat(undoRes.state().lastEventId()).isNull();
        assertThat(undoRes.event().undoneAt()).isNotNull();
        assertThat(reviewService.undoReview(userId, undoReq)).isEqualTo(undoRes);

        // Cannot undo already-undone event with a different undo ID.
        assertThatThrownBy(() -> reviewService.undoReview(userId, new ReviewDtos.UndoRequest(
                UUID.randomUUID(), block.id(), event1Id)))
                .isInstanceOf(DomainException.class)
                .hasFieldOrPropertyWithValue("code", "RESOURCE_VERSION_CONFLICT");

        // Archive and reopen flow.
        var archived = reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                UUID.randomUUID(), block.id(), ReviewAction.ARCHIVE, null, t1.plusSeconds(120), d1, 3, hash));
        assertThat(archived.state().state()).isEqualTo(ReviewCardState.ARCHIVED);
        assertThat(archived.state().dueAt()).isNull();

        var reopened = reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                UUID.randomUUID(), block.id(), ReviewAction.REOPEN, null, t1.plusSeconds(180), d1, 2, hash));
        assertThat(reopened.state().state()).isEqualTo(ReviewCardState.NEW);
        assertThat(reopened.state().reps()).isZero();
    }

    @Test
    void respectsCourseEndDatePreservesProgressOnSubjectMoveResetsOnContentEditAndIgnoresOutOfOrderReviews() {
        UUID userId = registerUser("fsrs-events");
        UUID otherUserId = registerUser("fsrs-other");
        var subjectA = subjectService.create(userId, new SubjectCommand("Subject A", null, null, "001"));
        var subjectB = subjectService.create(userId, new SubjectCommand("Subject B", null, null, "002"));
        var block = knowledgeBlockService.create(userId,
                new KnowledgeBlockCommand(subjectA.id(), null, "Theorem", "Original proof"));
        String hash = KnowledgeBlockContentHash.sha256(block.content());
        Instant base = Instant.now().minus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.MICROS);
        LocalDate baseDate = base.atOffset(ZoneOffset.UTC).toLocalDate();

        var setting = reviewService.updateSubjectSettings(userId, subjectA.id(),
                new ReviewDtos.SubjectSettingRequest(baseDate.plusDays(6), false));
        assertThat(setting.courseEndDate()).isEqualTo(baseDate.plusDays(6));
        assertThat(setting.concluded()).isFalse();
        assertThat(setting.concludedAt()).isNull();

        // EASY base interval is 8d, capped by remaining 6d / 2 = 3d.
        var reviewed = reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                UUID.randomUUID(), block.id(), ReviewAction.REVIEW, ReviewRating.EASY, base, baseDate, 10, hash));
        assertThat(reviewed.event().scheduledDays()).isEqualTo(3);

        // Out-of-order earlier review must NOT rewind state.
        var late = reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                UUID.randomUUID(), block.id(), ReviewAction.REVIEW, ReviewRating.AGAIN,
                base.minusSeconds(3600), baseDate, 5, hash));
        assertThat(late.state().state()).isEqualTo(ReviewCardState.REVIEW);
        assertThat(late.state().lastReviewedAt()).isEqualTo(base);
        assertThat(late.state().reps()).isEqualTo(1);

        // Pure subject move preserves review progress.
        var moved = knowledgeBlockService.update(userId, block.id(), block.version(),
                new KnowledgeBlockCommand(subjectB.id(), null, "Theorem", "Original proof"));

        // Content edit resets review state to NEW.
        var edited = knowledgeBlockService.update(userId, moved.id(), moved.version(),
                new KnowledgeBlockCommand(subjectB.id(), null, "Theorem", "Revised proof"));
        var changes = reviewService.changes(userId, 0L, 100);
        assertThat(changes.subjectSettings()).hasSize(1);
        assertThat(changes.states()).hasSize(1);
        assertThat(changes.states().getFirst().state()).isEqualTo(ReviewCardState.NEW);
        assertThat(changes.states().getFirst().reps()).isZero();
        assertThat(changes.states().getFirst().knowledgeBlockVersion()).isEqualTo(edited.version());
        assertThat(changes.events()).hasSize(2);

        // Conclude subject retains concludedAt on repeated concluded=true and clears on false.
        var concluded1 = reviewService.updateSubjectSettings(userId, subjectA.id(),
                new ReviewDtos.SubjectSettingRequest(baseDate.plusDays(6), true));
        assertThat(concluded1.concludedAt()).isNotNull();
        var concluded2 = reviewService.updateSubjectSettings(userId, subjectA.id(),
                new ReviewDtos.SubjectSettingRequest(baseDate.plusDays(10), true));
        assertThat(concluded2.concludedAt()).isEqualTo(concluded1.concludedAt());
        var resumed = reviewService.updateSubjectSettings(userId, subjectA.id(),
                new ReviewDtos.SubjectSettingRequest(null, false));
        assertThat(resumed.concluded()).isFalse();
        assertThat(resumed.concludedAt()).isNull();
        assertThat(resumed.courseEndDate()).isNull();

        // Cross-user isolation on changes stream.
        var otherChanges = reviewService.changes(otherUserId, 0L, 100);
        assertThat(otherChanges.states()).isEmpty();
        assertThat(otherChanges.subjectSettings()).isEmpty();
        assertThat(otherChanges.events()).isEmpty();
    }

    @Test
    void changesUsesRepeatableReadAndSubjectSettingsUpdateMaintainsMonotonicSequence() throws Exception {
        Method changesMethod = ReviewService.class.getMethod("changes", UUID.class, long.class, int.class);
        Transactional tx = changesMethod.getAnnotation(Transactional.class);
        assertThat(tx).isNotNull();
        assertThat(tx.readOnly()).isTrue();
        assertThat(tx.isolation()).isEqualTo(Isolation.REPEATABLE_READ);

        UUID userId = registerUser("fsrs-seq");
        var subject = subjectService.create(userId, new SubjectCommand("Linear Algebra", null, null, "001"));
        var block = knowledgeBlockService.create(userId,
                new KnowledgeBlockCommand(subject.id(), null, "Rank", "Row echelon rank"));
        String hash = KnowledgeBlockContentHash.sha256(block.content());
        Instant base = Instant.now().minus(1, ChronoUnit.HOURS).truncatedTo(ChronoUnit.MICROS);
        LocalDate baseDate = base.atOffset(ZoneOffset.UTC).toLocalDate();

        var s1 = reviewService.updateSubjectSettings(userId, subject.id(),
                new ReviewDtos.SubjectSettingRequest(baseDate.plusDays(14), false));
        var r1 = reviewService.recordReview(userId, new ReviewDtos.RecordRequest(
                UUID.randomUUID(), block.id(), ReviewAction.REVIEW, ReviewRating.GOOD, base, baseDate, 8, hash));
        var s2 = reviewService.updateSubjectSettings(userId, subject.id(),
                new ReviewDtos.SubjectSettingRequest(baseDate.plusDays(14), true));

        assertThat(s1.syncSeq()).isPositive();
        assertThat(r1.state().syncSeq()).isGreaterThan(s1.syncSeq());
        assertThat(r1.event().syncSeq()).isGreaterThan(r1.state().syncSeq());
        assertThat(s2.syncSeq()).isGreaterThan(r1.event().syncSeq());

        var changes = reviewService.changes(userId, 0L, 100);
        assertThat(changes.subjectSettings()).hasSize(1);
        assertThat(changes.subjectSettings().getFirst().syncSeq()).isEqualTo(s2.syncSeq());
        assertThat(changes.states()).hasSize(1);
        assertThat(changes.states().getFirst().syncSeq()).isEqualTo(r1.state().syncSeq());
        assertThat(changes.events()).hasSize(1);
        assertThat(changes.events().getFirst().syncSeq()).isEqualTo(r1.event().syncSeq());
        assertThat(changes.nextSeq()).isEqualTo(s2.syncSeq());
    }

    private UUID registerUser(String prefix) {
        return AuthTestAccounts.register(
                identityService,
                prefix + "-" + UUID.randomUUID().toString().substring(0, 8),
                "Str0ng!Pass",
                new DeviceCommand("dev-" + UUID.randomUUID(), "Test PC", DevicePlatform.WINDOWS)).user().id();
    }
}
