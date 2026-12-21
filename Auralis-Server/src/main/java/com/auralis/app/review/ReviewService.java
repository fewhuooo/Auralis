package com.auralis.app.review;

import com.auralis.app.knowledge.KnowledgeBlockContentHash;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.knowledge.KnowledgeBlockView;
import com.auralis.app.review.internal.Fsrs6Scheduler;
import com.auralis.app.review.internal.ReviewSyncSequenceAllocator;
import com.auralis.app.review.internal.persistence.ReviewEventEntity;
import com.auralis.app.review.internal.persistence.ReviewEventRepository;
import com.auralis.app.review.internal.persistence.ReviewStateEntity;
import com.auralis.app.review.internal.persistence.ReviewStateRepository;
import com.auralis.app.review.internal.persistence.ReviewSubjectSettingEntity;
import com.auralis.app.review.internal.persistence.ReviewSubjectSettingRepository;
import com.auralis.app.shared.domain.KnowledgeBlockContentChangedEvent;
import com.auralis.app.shared.domain.ReviewChangedEvent;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.subject.SubjectLockCoordinator;
import com.auralis.app.subject.SubjectService;
import jakarta.persistence.EntityManager;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/**
 * Single-step FSRS-6 review service.
 *
 * <p>Global lock DAG order:
 * subjects (UUID asc) -> knowledge_blocks -> review_subject_settings / review_states -> review_sync_high_water.</p>
 */
@Service
public class ReviewService {

    private static final long MAX_FUTURE_SKEW_SECONDS = 300L;

    private final ReviewStateRepository stateRepository;
    private final ReviewEventRepository eventRepository;
    private final ReviewSubjectSettingRepository subjectSettingRepository;
    private final KnowledgeBlockService knowledgeBlockService;
    private final SubjectService subjectService;
    private final SubjectLockCoordinator subjectLockCoordinator;
    private final ReviewSyncSequenceAllocator sequenceAllocator;
    private final ApplicationEventPublisher eventPublisher;
    private final ObjectMapper objectMapper;
    private final EntityManager entityManager;

    public ReviewService(
            ReviewStateRepository stateRepository,
            ReviewEventRepository eventRepository,
            ReviewSubjectSettingRepository subjectSettingRepository,
            KnowledgeBlockService knowledgeBlockService,
            SubjectService subjectService,
            SubjectLockCoordinator subjectLockCoordinator,
            ReviewSyncSequenceAllocator sequenceAllocator,
            ApplicationEventPublisher eventPublisher,
            ObjectMapper objectMapper,
            EntityManager entityManager) {
        this.stateRepository = stateRepository;
        this.eventRepository = eventRepository;
        this.subjectSettingRepository = subjectSettingRepository;
        this.knowledgeBlockService = knowledgeBlockService;
        this.subjectService = subjectService;
        this.subjectLockCoordinator = subjectLockCoordinator;
        this.sequenceAllocator = sequenceAllocator;
        this.eventPublisher = eventPublisher;
        this.objectMapper = objectMapper;
        this.entityManager = entityManager;
    }

    @Transactional(noRollbackFor = DomainException.class)
    public ReviewDtos.RecordResponse recordReview(UUID userId, ReviewDtos.RecordRequest request) {
        validateRecordRequest(request);
        Instant now = truncateMicros(Instant.now());
        Instant reviewedAt = request.reviewedAt() == null ? now : truncateMicros(request.reviewedAt());
        if (reviewedAt.isAfter(now.plusSeconds(MAX_FUTURE_SKEW_SECONDS))) {
            throw new DomainException("VALIDATION_FAILED", "reviewedAt cannot be more than 5 minutes in the future");
        }
        if (request.clientLocalDate() != null) {
            LocalDate utcDate = reviewedAt.atOffset(ZoneOffset.UTC).toLocalDate();
            long diffDays = Math.abs(ChronoUnit.DAYS.between(utcDate, request.clientLocalDate()));
            if (diffDays > 1) {
                throw new DomainException("VALIDATION_FAILED", "clientLocalDate must be within 1 day of reviewedAt UTC date");
            }
        }
        int durationSeconds = request.durationSeconds() == null ? 0 : request.durationSeconds();

        Optional<ReviewDtos.RecordResponse> earlyReplay = checkIdempotentReplay(userId, request, durationSeconds);
        if (earlyReplay.isPresent()) {
            return earlyReplay.get();
        }

        KnowledgeBlockView block = knowledgeBlockService.requireActiveKnowledgeBlockForMutation(
                userId, request.knowledgeBlockId());

        Optional<ReviewDtos.RecordResponse> lockedReplay = checkIdempotentReplay(userId, request, durationSeconds);
        if (lockedReplay.isPresent()) {
            return lockedReplay.get();
        }

        String actualContentHash = KnowledgeBlockContentHash.sha256(block.content());
        if (!actualContentHash.equals(request.contentHash())) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Knowledge block content has changed");
        }

        LocalDate courseEndDate = subjectSettingRepository.findByUserIdAndSubjectId(userId, block.subjectId())
                .map(ReviewSubjectSettingEntity::getCourseEndDate)
                .orElse(null);

        ReviewStateEntity existing = stateRepository.findForUpdate(userId, block.id()).orElse(null);
        boolean isOutOfOrderReview = request.action() == ReviewAction.REVIEW
                && existing != null
                && existing.getLastReviewedAt() != null
                && reviewedAt.isBefore(existing.getLastReviewedAt());

        UUID eventId = UUID.randomUUID();
        String beforeJson = existing == null ? null : toJson(snapshotOf(existing));
        double elapsedDays = 0.0;
        int scheduledDays = 0;
        ReviewStateEntity state;

        if (isOutOfOrderReview) {
            state = existing;
            long eventSeq = sequenceAllocator.nextSeq(userId);
            String afterJson = toJson(snapshotOf(state));
            ReviewEventEntity event = new ReviewEventEntity(
                    eventId, userId, block.id(), request.clientEventId(), request.action(), request.rating(),
                    reviewedAt, request.clientLocalDate(), 0.0, 0, durationSeconds, actualContentHash,
                    afterJson, afterJson, "{}", eventSeq, now);
            event = eventRepository.saveAndFlush(event);
            entityManager.refresh(event);
            ReviewDtos.RecordResponse response = new ReviewDtos.RecordResponse(
                    toEventView(event), toStateView(state, block.version()));
            event.setResponsePayload(toJson(response));
            eventRepository.saveAndFlush(event);
            return response;
        }

        Fsrs6Scheduler.Snapshot beforeSnapshot = existing == null ? null : snapshotOf(existing);
        ReviewCardState nextState;
        double nextDifficulty;
        double nextStability;
        Instant nextDueAt;
        Instant nextLastReviewedAt;
        int nextReps;
        int nextLapses;

        if (request.action() == ReviewAction.REVIEW) {
            Fsrs6Scheduler.Result result = Fsrs6Scheduler.schedule(
                    beforeSnapshot, request.rating(), reviewedAt, request.clientLocalDate(), courseEndDate);
            nextState = result.state();
            nextDifficulty = result.difficulty();
            nextStability = result.stability();
            nextDueAt = truncateMicros(result.dueAt());
            nextLastReviewedAt = truncateMicros(result.lastReviewedAt());
            nextReps = result.reps();
            nextLapses = result.lapses();
            elapsedDays = result.elapsedDays();
            scheduledDays = result.scheduledDays();
        } else if (request.action() == ReviewAction.ARCHIVE) {
            nextState = ReviewCardState.ARCHIVED;
            nextDifficulty = existing == null ? Fsrs6Scheduler.DEFAULT_DIFFICULTY : existing.getDifficulty();
            nextStability = existing == null ? 0.0 : existing.getStability();
            nextDueAt = null;
            nextLastReviewedAt = existing == null ? reviewedAt : existing.getLastReviewedAt();
            nextReps = existing == null ? 0 : existing.getReps();
            nextLapses = existing == null ? 0 : existing.getLapses();
        } else {
            nextState = ReviewCardState.NEW;
            nextDifficulty = Fsrs6Scheduler.DEFAULT_DIFFICULTY;
            nextStability = 0.0;
            nextDueAt = null;
            nextLastReviewedAt = null;
            nextReps = 0;
            nextLapses = 0;
        }

        long stateSeq = sequenceAllocator.nextSeq(userId);
        if (existing == null) {
            state = stateRepository.save(new ReviewStateEntity(
                    UUID.randomUUID(), userId, block.id(), nextState, nextDifficulty, nextStability,
                    nextDueAt, nextLastReviewedAt, nextReps, nextLapses, eventId, actualContentHash, stateSeq, now));
        } else {
            state = existing;
            state.apply(
                    nextState, nextDifficulty, nextStability, nextDueAt, nextLastReviewedAt,
                    nextReps, nextLapses, eventId, actualContentHash, stateSeq, now);
            state = stateRepository.save(state);
        }
        entityManager.flush();
        entityManager.refresh(state);

        long eventSeq = sequenceAllocator.nextSeq(userId);
        String afterJson = toJson(snapshotOf(state));
        ReviewEventEntity event = eventRepository.save(new ReviewEventEntity(
                eventId, userId, block.id(), request.clientEventId(), request.action(), request.rating(),
                reviewedAt, request.clientLocalDate(), elapsedDays, scheduledDays, durationSeconds,
                actualContentHash, beforeJson, afterJson, "{}", eventSeq, now));
        entityManager.flush();
        entityManager.refresh(event);

        ReviewDtos.RecordResponse response = new ReviewDtos.RecordResponse(
                toEventView(event), toStateView(state, block.version()));
        event.setResponsePayload(toJson(response));
        eventRepository.saveAndFlush(event);

        eventPublisher.publishEvent(new ReviewChangedEvent(userId, block.id(), state.getVersion(), state.getUpdatedAt()));
        return response;
    }

    @Transactional(noRollbackFor = DomainException.class)
    public ReviewDtos.UndoResponse undoReview(UUID userId, ReviewDtos.UndoRequest request) {
        Optional<ReviewEventEntity> existingUndo = eventRepository.findByUserIdAndUndoClientEventId(
                userId, request.clientUndoId());
        if (existingUndo.isPresent()) {
            return verifyAndBuildUndoReplay(userId, request, existingUndo.get());
        }

        KnowledgeBlockView block = knowledgeBlockService.requireActiveKnowledgeBlockForMutation(
                userId, request.knowledgeBlockId());

        Optional<ReviewEventEntity> lockedUndo = eventRepository.findByUserIdAndUndoClientEventId(
                userId, request.clientUndoId());
        if (lockedUndo.isPresent()) {
            return verifyAndBuildUndoReplay(userId, request, lockedUndo.get());
        }

        ReviewStateEntity state = stateRepository.findForUpdate(userId, block.id())
                .orElseThrow(() -> new DomainException("RESOURCE_VERSION_CONFLICT", "No review state to undo"));
        ReviewEventEntity target = eventRepository.findByUserIdAndClientEventId(userId, request.targetClientEventId())
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Review event was not found"));

        if (!target.getKnowledgeBlockId().equals(block.id())) {
            throw new DomainException("MUTATION_REJECTED", "Review event does not belong to the specified knowledge block");
        }
        if (target.getUndoneAt() != null) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Review event has already been undone");
        }
        if (!Objects.equals(state.getLastEventId(), target.getId())) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Only the latest review event can be undone");
        }

        Instant now = truncateMicros(Instant.now());
        long stateSeq = sequenceAllocator.nextSeq(userId);
        if (target.getBeforeStateJson() == null) {
            state.apply(
                    ReviewCardState.NEW, Fsrs6Scheduler.DEFAULT_DIFFICULTY, 0.0, null, null,
                    0, 0, null, state.getContentHash(), stateSeq, now);
        } else {
            Fsrs6Scheduler.Snapshot restored = fromJson(target.getBeforeStateJson(), Fsrs6Scheduler.Snapshot.class);
            state.apply(
                    restored.state(), restored.difficulty(), restored.stability(), restored.dueAt(),
                    restored.lastReviewedAt(), restored.reps(), restored.lapses(), null,
                    state.getContentHash(), stateSeq, now);
        }
        state = stateRepository.save(state);
        entityManager.flush();
        entityManager.refresh(state);

        long eventSeq = sequenceAllocator.nextSeq(userId);
        target.markUndone(now, request.clientUndoId(), eventSeq);
        target = eventRepository.save(target);
        entityManager.flush();
        entityManager.refresh(target);

        eventPublisher.publishEvent(new ReviewChangedEvent(userId, block.id(), state.getVersion(), state.getUpdatedAt()));
        return new ReviewDtos.UndoResponse(toEventView(target), toStateView(state, block.version()));
    }

    @Transactional(noRollbackFor = DomainException.class)
    public ReviewDtos.SubjectSettingView updateSubjectSettings(
            UUID userId, UUID subjectId, ReviewDtos.SubjectSettingRequest request) {
        subjectLockCoordinator.lockSubjects(userId, List.of(subjectId));
        subjectService.requireActiveSubject(userId, subjectId);

        Instant now = truncateMicros(Instant.now());
        boolean concluded = Boolean.TRUE.equals(request.concluded());

        ReviewSubjectSettingEntity setting = subjectSettingRepository.findForUpdate(userId, subjectId).orElse(null);
        long syncSeq = sequenceAllocator.nextSeq(userId);
        Instant concludedAt;
        if (concluded) {
            concludedAt = (setting != null && setting.isConcluded() && setting.getConcludedAt() != null)
                    ? setting.getConcludedAt()
                    : now;
        } else {
            concludedAt = null;
        }

        if (setting == null) {
            setting = new ReviewSubjectSettingEntity(
                    subjectId, userId, request.courseEndDate(), concluded, concludedAt, syncSeq, now);
        } else {
            setting.update(request.courseEndDate(), concluded, concludedAt, syncSeq, now);
        }
        setting = subjectSettingRepository.save(setting);
        entityManager.flush();
        entityManager.refresh(setting);

        eventPublisher.publishEvent(new ReviewChangedEvent(userId, subjectId, setting.getVersion(), setting.getUpdatedAt()));
        return toSettingView(setting);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ReviewDtos.ChangesResponse changes(UUID userId, long afterSeq, int limit) {
        int fetchSize = limit + 1;
        PageRequest pageRequest = PageRequest.of(0, fetchSize);

        List<ReviewStateEntity> stateRows = stateRepository
                .findByUserIdAndSyncSeqGreaterThanOrderBySyncSeqAsc(userId, afterSeq, pageRequest);
        List<ReviewSubjectSettingEntity> settingRows = subjectSettingRepository
                .findByUserIdAndSyncSeqGreaterThanOrderBySyncSeqAsc(userId, afterSeq, pageRequest);
        List<ReviewEventEntity> eventRows = eventRepository
                .findByUserIdAndSyncSeqGreaterThanOrderBySyncSeqAsc(userId, afterSeq, pageRequest);

        record ChangeEntry(long seq, ReviewStateEntity state, ReviewSubjectSettingEntity setting, ReviewEventEntity event) {
        }

        List<ChangeEntry> merged = new ArrayList<>(stateRows.size() + settingRows.size() + eventRows.size());
        for (ReviewStateEntity row : stateRows) merged.add(new ChangeEntry(row.getSyncSeq(), row, null, null));
        for (ReviewSubjectSettingEntity row : settingRows) merged.add(new ChangeEntry(row.getSyncSeq(), null, row, null));
        for (ReviewEventEntity row : eventRows) merged.add(new ChangeEntry(row.getSyncSeq(), null, null, row));
        merged.sort(Comparator.comparingLong(ChangeEntry::seq));

        boolean hasMore = merged.size() > limit;
        List<ChangeEntry> page = hasMore ? merged.subList(0, limit) : merged;

        List<UUID> blockIds = new ArrayList<>();
        for (ChangeEntry entry : page) {
            if (entry.state() != null) {
                blockIds.add(entry.state().getKnowledgeBlockId());
            }
        }
        Map<UUID, Long> blockVersions = blockIds.isEmpty()
                ? Map.of()
                : new HashMap<>(knowledgeBlockService.findVersionsByIds(userId, blockIds));

        List<ReviewStateView> states = new ArrayList<>();
        List<ReviewDtos.SubjectSettingView> settings = new ArrayList<>();
        List<ReviewDtos.EventView> events = new ArrayList<>();
        long nextSeq = afterSeq;

        for (ChangeEntry entry : page) {
            if (entry.seq() > nextSeq) {
                nextSeq = entry.seq();
            }
            if (entry.state() != null) {
                long kbVersion = blockVersions.getOrDefault(entry.state().getKnowledgeBlockId(), 0L);
                states.add(toStateView(entry.state(), kbVersion));
            } else if (entry.setting() != null) {
                settings.add(toSettingView(entry.setting()));
            } else if (entry.event() != null) {
                events.add(toEventView(entry.event()));
            }
        }

        return new ReviewDtos.ChangesResponse(states, settings, events, nextSeq, hasMore);
    }

    @EventListener
    public void onContentChanged(KnowledgeBlockContentChangedEvent event) {
        ReviewStateEntity existing = stateRepository.findForUpdate(event.userId(), event.knowledgeBlockId()).orElse(null);
        if (existing == null) {
            return;
        }
        Instant now = truncateMicros(Instant.now());
        long syncSeq = sequenceAllocator.nextSeq(event.userId());
        existing.resetForContent(event.contentHash(), syncSeq, now);
        stateRepository.saveAndFlush(existing);
        eventPublisher.publishEvent(new ReviewChangedEvent(
                event.userId(), event.knowledgeBlockId(), existing.getVersion(), existing.getUpdatedAt()));
    }

    private void validateRecordRequest(ReviewDtos.RecordRequest request) {
        if (request.action() == ReviewAction.REVIEW && request.rating() == null) {
            throw new DomainException("VALIDATION_FAILED", "rating is required for REVIEW action");
        }
        if (request.action() != ReviewAction.REVIEW && request.rating() != null) {
            throw new DomainException("VALIDATION_FAILED", "rating must be null for non-REVIEW actions");
        }
    }

    private Optional<ReviewDtos.RecordResponse> checkIdempotentReplay(
            UUID userId, ReviewDtos.RecordRequest request, int durationSeconds) {
        Optional<ReviewEventEntity> existing = eventRepository.findByUserIdAndClientEventId(
                userId, request.clientEventId());
        if (existing.isEmpty()) {
            return Optional.empty();
        }
        ReviewEventEntity event = existing.get();
        boolean matches = event.getKnowledgeBlockId().equals(request.knowledgeBlockId())
                && event.getAction() == request.action()
                && Objects.equals(event.getRating(), request.rating())
                && event.getContentHash().equals(request.contentHash())
                && event.getDurationSeconds() == durationSeconds
                && (request.reviewedAt() == null || event.getReviewedAt().equals(truncateMicros(request.reviewedAt())))
                && Objects.equals(event.getClientLocalDate(), request.clientLocalDate());
        if (!matches) {
            throw new DomainException("MUTATION_REJECTED", "clientEventId was already used with different payload");
        }
        return Optional.of(fromJson(event.getResponsePayload(), ReviewDtos.RecordResponse.class));
    }

    private ReviewDtos.UndoResponse verifyAndBuildUndoReplay(
            UUID userId, ReviewDtos.UndoRequest request, ReviewEventEntity event) {
        if (!event.getKnowledgeBlockId().equals(request.knowledgeBlockId())
                || !event.getClientEventId().equals(request.targetClientEventId())) {
            throw new DomainException("MUTATION_REJECTED", "clientUndoId was already used with different payload");
        }
        ReviewStateEntity state = stateRepository.findForUpdate(userId, request.knowledgeBlockId())
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Review state was not found"));
        long kbVersion = knowledgeBlockService.findVersionsByIds(userId, List.of(request.knowledgeBlockId()))
                .getOrDefault(request.knowledgeBlockId(), 0L);
        return new ReviewDtos.UndoResponse(toEventView(event), toStateView(state, kbVersion));
    }

    private Fsrs6Scheduler.Snapshot snapshotOf(ReviewStateEntity entity) {
        return new Fsrs6Scheduler.Snapshot(
                entity.getState(),
                entity.getDifficulty(),
                entity.getStability(),
                entity.getDueAt(),
                entity.getLastReviewedAt(),
                entity.getReps(),
                entity.getLapses());
    }

    private ReviewStateView toStateView(ReviewStateEntity entity, long knowledgeBlockVersion) {
        return new ReviewStateView(
                entity.getId(),
                entity.getUserId(),
                entity.getKnowledgeBlockId(),
                knowledgeBlockVersion,
                entity.getState(),
                entity.getDifficulty(),
                entity.getStability(),
                entity.getDueAt(),
                entity.getLastReviewedAt(),
                entity.getReps(),
                entity.getLapses(),
                entity.getLastEventId(),
                entity.getContentHash(),
                entity.getSyncSeq(),
                entity.getVersion(),
                entity.getCreatedAt(),
                entity.getUpdatedAt());
    }

    private ReviewDtos.EventView toEventView(ReviewEventEntity entity) {
        return new ReviewDtos.EventView(
                entity.getId(),
                entity.getKnowledgeBlockId(),
                entity.getClientEventId(),
                entity.getAction(),
                entity.getRating(),
                entity.getReviewedAt(),
                entity.getElapsedDays(),
                entity.getScheduledDays(),
                entity.getDurationSeconds(),
                entity.getContentHash(),
                entity.getUndoneAt(),
                entity.getSyncSeq());
    }

    private ReviewDtos.SubjectSettingView toSettingView(ReviewSubjectSettingEntity entity) {
        return new ReviewDtos.SubjectSettingView(
                entity.getSubjectId(),
                entity.getCourseEndDate(),
                entity.isConcluded(),
                entity.getConcludedAt(),
                entity.getSyncSeq(),
                entity.getVersion(),
                entity.getUpdatedAt());
    }

    private static Instant truncateMicros(Instant instant) {
        return instant.truncatedTo(ChronoUnit.MICROS);
    }

    private String toJson(Object value) {
        return objectMapper.writeValueAsString(value);
    }

    private <T> T fromJson(String json, Class<T> type) {
        return objectMapper.readValue(json, type);
    }
}
