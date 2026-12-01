package com.auralis.app.focus.internal.persistence;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface FocusSessionRepository extends JpaRepository<FocusSessionEntity, UUID> {
    Optional<FocusSessionEntity> findByUserIdAndClientSessionId(UUID userId, UUID clientSessionId);

    @Query("select coalesce(max(f.userSeq), 0) from FocusSessionEntity f where f.userId = :userId")
    long findMaxUserSeqByUserId(@Param("userId") UUID userId);

    List<FocusSessionEntity> findByUserIdAndUserSeqGreaterThanOrderByUserSeqAsc(
            UUID userId, long afterSeq, Pageable pageable);
}
