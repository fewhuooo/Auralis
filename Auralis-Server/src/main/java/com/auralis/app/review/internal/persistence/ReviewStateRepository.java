package com.auralis.app.review.internal.persistence;

import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ReviewStateRepository extends JpaRepository<ReviewStateEntity, UUID> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select state from ReviewStateEntity state where state.userId = :userId "
            + "and state.knowledgeBlockId = :knowledgeBlockId")
    Optional<ReviewStateEntity> findForUpdate(
            @Param("userId") UUID userId, @Param("knowledgeBlockId") UUID knowledgeBlockId);

    List<ReviewStateEntity> findByUserIdAndSyncSeqGreaterThanOrderBySyncSeqAsc(
            UUID userId, long afterSeq, Pageable pageable);
}
