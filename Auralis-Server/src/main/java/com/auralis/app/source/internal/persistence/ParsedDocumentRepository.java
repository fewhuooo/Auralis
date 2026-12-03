package com.auralis.app.source.internal.persistence;

import com.auralis.app.source.ParsedDocumentStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.List;
import java.util.UUID;
import java.time.Instant;

public interface ParsedDocumentRepository extends JpaRepository<ParsedDocumentEntity, UUID> {

    Optional<ParsedDocumentEntity> findByIdAndUserId(UUID id, UUID userId);

    Optional<ParsedDocumentEntity> findFirstByUserIdAndSourceIdAndIngestionRevisionAndStatus(
            UUID userId, UUID sourceId, UUID ingestionRevision, ParsedDocumentStatus status);

    List<ParsedDocumentEntity> findAllByUserIdAndSourceIdAndIngestionRevision(
            UUID userId, UUID sourceId, UUID ingestionRevision);

    List<ParsedDocumentEntity> findAllByStatusInAndObjectDeletedAtIsNullAndUpdatedAtBefore(
            List<ParsedDocumentStatus> statuses, Instant cutoff);

    @Query("""
            select doc from ParsedDocumentEntity doc
            where doc.objectDeletedAt is null
              and exists (
                select 1 from SourceEntity source
                where source.id = doc.sourceId
                  and source.userId = doc.userId
                  and source.deletedAt is not null
                  and source.deletedAt < :deletedCutoff
              )
            """)
    List<ParsedDocumentEntity> findAllUnpurgedForDeletedSourcesBefore(
            @Param("deletedCutoff") Instant deletedCutoff);
}
