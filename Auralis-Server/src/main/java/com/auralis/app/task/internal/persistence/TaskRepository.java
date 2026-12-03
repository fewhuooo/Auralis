package com.auralis.app.task.internal.persistence;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface TaskRepository extends JpaRepository<TaskEntity, UUID> {

    Optional<TaskEntity> findByIdAndUserIdAndDeletedAtIsNull(UUID id, UUID userId);

    Optional<TaskEntity> findByIdAndUserId(UUID id, UUID userId);

    @Query("select task.id as id, task.subjectId as subjectId from TaskEntity task where task.id = :id and task.userId = :userId")
    Optional<OwnerSubjectSnapshot> findOwnerSubjectSnapshot(@Param("id") UUID id, @Param("userId") UUID userId);

    boolean existsByIdAndUserId(UUID id, UUID userId);

    interface OwnerSubjectSnapshot {
        UUID getId();

        UUID getSubjectId();
    }

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select task from TaskEntity task where task.id = :id and task.userId = :userId and task.deletedAt is null")
    Optional<TaskEntity> findActiveForUpdate(@Param("id") UUID id, @Param("userId") UUID userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select task from TaskEntity task where task.id = :id and task.userId = :userId")
    Optional<TaskEntity> findForUpdate(@Param("id") UUID id, @Param("userId") UUID userId);

    List<TaskEntity> findAllByUserIdAndSubjectIdAndDeletedAtIsNullOrderByIdAsc(UUID userId, UUID subjectId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select task from TaskEntity task where task.userId = :userId "
            + "and task.subjectId = :subjectId and task.deletedAt is null order by task.id asc")
    List<TaskEntity> findAllForUpdateByUserIdAndSubjectIdAndDeletedAtIsNullOrderByIdAsc(
            @Param("userId") UUID userId, @Param("subjectId") UUID subjectId);

    List<TaskEntity> findAllByUserIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(
            UUID userId, Pageable pageable);

    @Query("""
            select task from TaskEntity task
            where task.userId = :userId and task.deletedAt is null
              and (task.updatedAt < :updatedAt
                or (task.updatedAt = :updatedAt and task.id > :id))
            order by task.updatedAt desc, task.id asc
            """)
    List<TaskEntity> findPageAfter(
            @Param("userId") UUID userId,
            @Param("updatedAt") java.time.Instant updatedAt,
            @Param("id") UUID id,
            Pageable pageable);

    List<TaskEntity> findByUserIdOrderByIdAsc(UUID userId, Pageable pageable);

    List<TaskEntity> findByUserIdAndIdGreaterThanOrderByIdAsc(UUID userId, UUID id, Pageable pageable);
}
