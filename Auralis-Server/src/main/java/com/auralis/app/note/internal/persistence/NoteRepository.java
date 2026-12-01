package com.auralis.app.note.internal.persistence;

import com.auralis.app.note.NoteKind;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface NoteRepository extends JpaRepository<NoteEntity, UUID> {

    Optional<NoteEntity> findByIdAndUserIdAndDeletedAtIsNull(UUID id, UUID userId);

    @Query("select note.subjectId from NoteEntity note where note.id = :id and note.userId = :userId")
    Optional<UUID> findSubjectIdByIdAndUserId(@Param("id") UUID id, @Param("userId") UUID userId);

    @Query("""
            select note.subjectId as subjectId, note.sourceId as sourceId from NoteEntity note
            where note.id = :id and note.userId = :userId
            """)
    Optional<MutationLinks> findMutationLinks(@Param("id") UUID id, @Param("userId") UUID userId);

    interface MutationLinks {
        UUID getSubjectId();

        UUID getSourceId();
    }

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select note from NoteEntity note where note.id = :id and note.userId = :userId and note.deletedAt is null")
    Optional<NoteEntity> findActiveForUpdate(@Param("id") UUID id, @Param("userId") UUID userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select note from NoteEntity note where note.id = :id and note.userId = :userId")
    Optional<NoteEntity> findForUpdate(@Param("id") UUID id, @Param("userId") UUID userId);

    Optional<NoteEntity> findFirstByUserIdAndSourceIdAndNoteKindAndDeletedAtIsNull(
            UUID userId, UUID sourceId, NoteKind noteKind);

    Optional<NoteEntity> findFirstByUserIdAndSubjectIdAndNoteKindAndDeletedAtIsNull(
            UUID userId, UUID subjectId, NoteKind noteKind);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select note from NoteEntity note where note.userId = :userId "
            + "and note.subjectId = :subjectId and note.deletedAt is null order by note.id asc")
    List<NoteEntity> findAllForUpdateByUserIdAndSubjectIdAndDeletedAtIsNullOrderByIdAsc(
            @Param("userId") UUID userId, @Param("subjectId") UUID subjectId);

    List<NoteEntity> findAllByUserIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(UUID userId, Pageable pageable);

    @Query("""
            select note from NoteEntity note
            where note.userId = :userId and note.deletedAt is null
              and (note.updatedAt < :updatedAt
                or (note.updatedAt = :updatedAt and note.id > :id))
            order by note.updatedAt desc, note.id asc
            """)
    List<NoteEntity> findPageAfter(
            @Param("userId") UUID userId,
            @Param("updatedAt") Instant updatedAt,
            @Param("id") UUID id,
            Pageable pageable);

    List<NoteEntity> findAllByUserIdAndSubjectIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(
            UUID userId, UUID subjectId, Pageable pageable);

    @Query("""
            select note from NoteEntity note
            where note.userId = :userId and note.subjectId = :subjectId and note.deletedAt is null
              and (note.updatedAt < :updatedAt
                or (note.updatedAt = :updatedAt and note.id > :id))
            order by note.updatedAt desc, note.id asc
            """)
    List<NoteEntity> findSubjectPageAfter(
            @Param("userId") UUID userId,
            @Param("subjectId") UUID subjectId,
            @Param("updatedAt") Instant updatedAt,
            @Param("id") UUID id,
            Pageable pageable);

    List<NoteEntity> findAllByUserIdOrderByUpdatedAtDescIdAsc(UUID userId);

    List<NoteEntity> findByUserIdOrderByIdAsc(UUID userId, Pageable pageable);

    List<NoteEntity> findByUserIdAndIdGreaterThanOrderByIdAsc(UUID userId, UUID id, Pageable pageable);
}
