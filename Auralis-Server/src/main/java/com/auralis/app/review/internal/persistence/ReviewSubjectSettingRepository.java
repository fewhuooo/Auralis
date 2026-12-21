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

public interface ReviewSubjectSettingRepository extends JpaRepository<ReviewSubjectSettingEntity, UUID> {
    Optional<ReviewSubjectSettingEntity> findByUserIdAndSubjectId(UUID userId, UUID subjectId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select setting from ReviewSubjectSettingEntity setting where setting.userId = :userId "
            + "and setting.subjectId = :subjectId")
    Optional<ReviewSubjectSettingEntity> findForUpdate(
            @Param("userId") UUID userId, @Param("subjectId") UUID subjectId);

    List<ReviewSubjectSettingEntity> findByUserIdAndSyncSeqGreaterThanOrderBySyncSeqAsc(
            UUID userId, long afterSeq, Pageable pageable);
}
