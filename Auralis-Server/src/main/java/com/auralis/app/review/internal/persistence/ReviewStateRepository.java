package com.auralis.app.review.internal.persistence;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import jakarta.persistence.LockModeType;

public interface ReviewStateRepository extends JpaRepository<ReviewStateEntity, UUID> {
    Optional<ReviewStateEntity> findByUserIdAndKnowledgeBlockId(UUID userId, UUID knowledgeBlockId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select state from ReviewStateEntity state where state.userId = :userId "
            + "and state.knowledgeBlockId = :knowledgeBlockId")
    Optional<ReviewStateEntity> findForUpdateByUserIdAndKnowledgeBlockId(
            @Param("userId") UUID userId, @Param("knowledgeBlockId") UUID knowledgeBlockId);

    @Query("""
            select rs as state, kb.version as knowledgeBlockVersion
            from ReviewStateEntity rs
            left join KnowledgeBlockEntity kb on kb.id = rs.knowledgeBlockId and kb.userId = rs.userId
            where rs.userId = :userId and rs.syncSeq > :afterSeq
            order by rs.syncSeq asc
            """)
    List<ChangeRow> findChangesAfterSeq(@Param("userId") UUID userId,
                                        @Param("afterSeq") long afterSeq,
                                        Pageable pageable);

    interface ChangeRow {
        ReviewStateEntity getState();
        Long getKnowledgeBlockVersion();
    }
}
