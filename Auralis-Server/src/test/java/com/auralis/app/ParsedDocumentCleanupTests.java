package com.auralis.app;

import com.auralis.app.source.AssetStoragePort;
import com.auralis.app.source.ParsedDocumentCleanupService;
import com.auralis.app.source.ParsedDocumentStatus;
import com.auralis.app.source.internal.persistence.ParsedDocumentEntity;
import com.auralis.app.source.internal.persistence.ParsedDocumentRepository;
import com.auralis.app.source.internal.persistence.SourceRepository;
import com.auralis.app.source.internal.persistence.SourceEntity;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.test.util.ReflectionTestUtils;
import java.util.Optional;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ParsedDocumentCleanupTests {

    @Test
    void removesExpiredUploadAndSupersededObjectsButKeepsRows() {
        ParsedDocumentRepository repository = mock(ParsedDocumentRepository.class);
        AssetStoragePort storage = mock(AssetStoragePort.class);
        Clock clock = Clock.fixed(Instant.parse("2026-08-24T00:00:00Z"), ZoneOffset.UTC);
        ParsedDocumentCleanupService cleanup = cleanup(repository, storage, clock);
        ParsedDocumentEntity uploading = document(ParsedDocumentStatus.UPLOADING, "upload-key");
        ParsedDocumentEntity superseded = document(ParsedDocumentStatus.SUPERSEDED, "old-key");
        when(repository.findAllByStatusInAndObjectDeletedAtIsNullAndUpdatedAtBefore(anyList(), any(Instant.class)))
                .thenReturn(List.of(uploading), List.of(superseded));
        when(repository.findByIdAndUserId(uploading.getId(), uploading.getUserId())).thenReturn(Optional.of(uploading));
        when(repository.findByIdAndUserId(superseded.getId(), superseded.getUserId())).thenReturn(Optional.of(superseded));

        assertThat(cleanup.purgeExpired(clock.instant())).isEqualTo(2);

        verify(storage).deleteObject("upload-key");
        verify(storage).deleteObject("old-key");
        verify(repository, org.mockito.Mockito.times(2)).saveAndFlush(uploading);
        verify(repository).saveAndFlush(superseded);
    }

    @Test
    void doesNotDeleteAnObjectTwice() {
        ParsedDocumentRepository repository = mock(ParsedDocumentRepository.class);
        AssetStoragePort storage = mock(AssetStoragePort.class);
        ParsedDocumentEntity alreadyDeleted = document(ParsedDocumentStatus.REJECTED, "deleted-key");
        alreadyDeleted.markObjectDeleted();
        when(repository.findByIdAndUserId(alreadyDeleted.getId(), alreadyDeleted.getUserId())).thenReturn(Optional.of(alreadyDeleted));
        when(repository.findAllByStatusInAndObjectDeletedAtIsNullAndUpdatedAtBefore(anyList(), any(Instant.class)))
                .thenReturn(List.of(alreadyDeleted), List.of());

        ParsedDocumentCleanupService cleanup = cleanup(repository, storage, Clock.systemUTC());
        assertThat(cleanup.purgeExpired(Instant.now())).isZero();
        verify(storage, never()).deleteObject("deleted-key");
    }

    @Test
    void purgesParsedDocumentObjectsUnderExpiredSoftDeletedSourcesOnly() {
        ParsedDocumentRepository repository = mock(ParsedDocumentRepository.class);
        AssetStoragePort storage = mock(AssetStoragePort.class);
        Clock clock = Clock.fixed(Instant.parse("2026-08-24T00:00:00Z"), ZoneOffset.UTC);
        SourceRepository sources = mock(SourceRepository.class);
        PlatformTransactionManager manager = mock(PlatformTransactionManager.class);
        when(manager.getTransaction(any())).thenAnswer(invocation -> new SimpleTransactionStatus());
        ParsedDocumentCleanupService cleanup = new ParsedDocumentCleanupService(
                repository, storage, clock, sources, manager, 24, 30);

        UUID userId = UUID.randomUUID();
        UUID deletedSourceId = UUID.randomUUID();
        SourceEntity expiredDeletedSource = mock(SourceEntity.class);
        when(expiredDeletedSource.getId()).thenReturn(deletedSourceId);
        when(expiredDeletedSource.getUserId()).thenReturn(userId);
        when(expiredDeletedSource.getDeletedAt()).thenReturn(Instant.parse("2026-01-01T00:00:00Z"));
        when(sources.findAllByDeletedAtBefore(any(Instant.class))).thenReturn(List.of(expiredDeletedSource));
        when(sources.findForUpdateByIdAndUserId(deletedSourceId, userId))
                .thenReturn(Optional.of(expiredDeletedSource));

        ParsedDocumentEntity accepted = document(userId, deletedSourceId, ParsedDocumentStatus.ACCEPTED, "accepted-key");
        ParsedDocumentEntity validating = document(userId, deletedSourceId, ParsedDocumentStatus.VALIDATING, "validating-key");
        ParsedDocumentEntity failed = document(userId, deletedSourceId, ParsedDocumentStatus.FAILED, "failed-key");
        when(repository.findAllByStatusInAndObjectDeletedAtIsNullAndUpdatedAtBefore(anyList(), any(Instant.class)))
                .thenReturn(List.of(), List.of());
        when(repository.findAllUnpurgedForDeletedSourcesBefore(any(Instant.class)))
                .thenReturn(List.of(accepted, validating, failed));
        when(repository.findByIdAndUserId(accepted.getId(), userId)).thenReturn(Optional.of(accepted));
        when(repository.findByIdAndUserId(validating.getId(), userId)).thenReturn(Optional.of(validating));
        when(repository.findByIdAndUserId(failed.getId(), userId)).thenReturn(Optional.of(failed));

        assertThat(cleanup.purgeExpired(clock.instant())).isEqualTo(3);

        verify(storage).deleteObject("accepted-key");
        verify(storage).deleteObject("validating-key");
        verify(storage).deleteObject("failed-key");
        assertThat(accepted.getStatus()).isEqualTo(ParsedDocumentStatus.SUPERSEDED);
        assertThat(validating.getStatus()).isEqualTo(ParsedDocumentStatus.REJECTED);
        assertThat(accepted.getObjectDeletedAt()).isNotNull();
        assertThat(validating.getObjectDeletedAt()).isNotNull();
        assertThat(failed.getObjectDeletedAt()).isNotNull();
    }

    private ParsedDocumentCleanupService cleanup(ParsedDocumentRepository repository, AssetStoragePort storage, Clock clock) {
        SourceRepository sources = mock(SourceRepository.class);
        when(sources.findForUpdateByIdAndUserId(any(), any())).thenReturn(Optional.of(mock(SourceEntity.class)));
        PlatformTransactionManager manager = mock(PlatformTransactionManager.class);
        when(manager.getTransaction(any())).thenAnswer(invocation -> new SimpleTransactionStatus());
        return new ParsedDocumentCleanupService(repository, storage, clock, sources, manager, 24, 30);
    }

    private ParsedDocumentEntity document(ParsedDocumentStatus status, String key) {
        return document(UUID.randomUUID(), UUID.randomUUID(), status, key);
    }

    private ParsedDocumentEntity document(UUID userId, UUID sourceId, ParsedDocumentStatus status, String key) {
        ParsedDocumentEntity entity = new ParsedDocumentEntity(
                UUID.randomUUID(), userId, sourceId, UUID.randomUUID(),
                1, "pdfjs", "1", "1", null, "a".repeat(64), "b".repeat(64), 10, key);
        if (status == ParsedDocumentStatus.SUPERSEDED) {
            entity.supersede();
        } else if (status == ParsedDocumentStatus.REJECTED) {
            entity.reject();
        } else if (status == ParsedDocumentStatus.ACCEPTED) {
            entity.accept("c".repeat(64), UUID.randomUUID());
        } else {
            ReflectionTestUtils.setField(entity, "status", status);
        }
        ReflectionTestUtils.setField(entity, "updatedAt", Instant.parse("2026-01-01T00:00:00Z"));
        return entity;
    }
}
