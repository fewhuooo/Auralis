package com.auralis.app.review.internal.persistence;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ReviewEventRepository extends JpaRepository<ReviewEventEntity, UUID> {
    Optional<ReviewEventEntity> findByUserIdAndClientEventId(UUID userId, UUID clientEventId);

    Optional<ReviewEventEntity> findByUserIdAndUndoClientEventId(UUID userId, UUID undoClientEventId);

    List<ReviewEventEntity> findByUserIdAndSyncSeqGreaterThanOrderBySyncSeqAsc(
            UUID userId, long afterSeq, Pageable pageable);
}
