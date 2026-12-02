package com.auralis.app.source;

import com.auralis.app.source.internal.persistence.ParsedDocumentEntity;
import com.auralis.app.source.internal.persistence.ParsedDocumentRepository;
import com.auralis.app.source.internal.persistence.SourceEntity;
import com.auralis.app.source.internal.persistence.SourceRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Deletes unneeded payload objects while retaining the audit row. */
@Service
public class ParsedDocumentCleanupService {

    private static final Logger log = LoggerFactory.getLogger(ParsedDocumentCleanupService.class);

    private final ParsedDocumentRepository repository;
    private final AssetStoragePort assetStorage;
    private final Clock clock;
    private final Duration uploadTimeout;
    private final Duration metadataRetention;
    private final SourceRepository sources;
    private final TransactionTemplate transactions;

    public ParsedDocumentCleanupService(
            ParsedDocumentRepository repository,
            AssetStoragePort assetStorage,
            Clock clock,
            SourceRepository sources,
            PlatformTransactionManager transactionManager,
            @Value("${auralis.ai.parsed-document-upload-timeout-hours:24}") long uploadTimeoutHours,
            @Value("${auralis.ai.parsed-document-retention-days:30}") long retentionDays) {
        this.repository = repository;
        this.assetStorage = assetStorage;
        this.clock = clock;
        this.sources = sources;
        this.transactions = new TransactionTemplate(transactionManager);
        this.uploadTimeout = Duration.ofHours(Math.max(1, uploadTimeoutHours));
        this.metadataRetention = Duration.ofDays(Math.max(1, retentionDays));
    }

    @Transactional(propagation = Propagation.NEVER)
    public int purgeExpired(Instant now) {
        int purged = 0;
        purged += purge(repository.findAllByStatusInAndUpdatedAtBefore(
                List.of(ParsedDocumentStatus.UPLOADING, ParsedDocumentStatus.REJECTED),
                now.minus(uploadTimeout)), now.minus(uploadTimeout));
        Instant deletedCutoff = now.minus(metadataRetention);
        purged += purge(repository.findAllByStatusInAndUpdatedAtBefore(
                List.of(ParsedDocumentStatus.SUPERSEDED), deletedCutoff), deletedCutoff);
        purged += purgeDeletedSources(deletedCutoff);
        return purged;
    }

    private int purgeDeletedSources(Instant deletedCutoff) {
        int purged = 0;
        Set<UUID> seenSources = new HashSet<>();
        for (SourceEntity source : sources.findAllByDeletedAtBefore(deletedCutoff)) {
            if (!seenSources.add(source.getId())) {
                continue;
            }
            for (ParsedDocumentEntity candidate : repository.findAllByUserIdAndSourceIdAndObjectDeletedAtIsNull(
                    source.getUserId(), source.getId())) {
                try {
                    String objectKey = transactions.execute(status -> {
                        SourceEntity lockedSource = sources
                                .findForUpdateByIdAndUserId(candidate.getSourceId(), candidate.getUserId())
                                .orElse(null);
                        if (lockedSource == null || lockedSource.getDeletedAt() == null
                                || !lockedSource.getDeletedAt().isBefore(deletedCutoff)) {
                            return null;
                        }
                        ParsedDocumentEntity current = repository.findByIdAndUserId(
                                candidate.getId(), candidate.getUserId()).orElse(null);
                        if (current == null || current.getObjectDeletedAt() != null) {
                            return null;
                        }
                        if (current.getStatus() == ParsedDocumentStatus.UPLOADING
                                || current.getStatus() == ParsedDocumentStatus.VALIDATING) {
                            current.reject();
                            repository.saveAndFlush(current);
                        } else if (current.getStatus() == ParsedDocumentStatus.ACCEPTED) {
                            current.supersede();
                            repository.saveAndFlush(current);
                        }
                        return current.getObjectKey();
                    });
                    if (objectKey == null) {
                        continue;
                    }
                    assetStorage.deleteObject(objectKey);
                    transactions.executeWithoutResult(status -> {
                        if (sources.findForUpdateByIdAndUserId(candidate.getSourceId(), candidate.getUserId()).isEmpty()) {
                            return;
                        }
                        repository.findByIdAndUserId(candidate.getId(), candidate.getUserId()).ifPresent(current -> {
                            current.markObjectDeleted();
                            repository.saveAndFlush(current);
                        });
                    });
                    purged++;
                    log.info("PARSED_DOCUMENT_OBJECT_PURGED_FOR_DELETED_SOURCE parsedDocumentId={} sourceId={} status={}",
                            candidate.getId(), candidate.getSourceId(), candidate.getStatus());
                } catch (RuntimeException exception) {
                    log.warn("PARSED_DOCUMENT_OBJECT_PURGE_FAILED parsedDocumentId={} errorType={}",
                            candidate.getId(), exception.getClass().getSimpleName());
                }
            }
        }
        return purged;
    }

    @Scheduled(
            fixedDelayString = "${auralis.ai.parsed-document-cleanup-delay-millis:3600000}",
            initialDelayString = "${auralis.ai.parsed-document-cleanup-initial-delay-millis:60000}")
    public void scheduledPurgeExpired() {
        purgeExpired(clock.instant());
    }

    private int purge(List<ParsedDocumentEntity> documents, Instant cutoff) {
        int purged = 0;
        for (ParsedDocumentEntity candidate : documents) {
            try {
                String objectKey = transactions.execute(status -> {
                    if (sources.findForUpdateByIdAndUserId(candidate.getSourceId(), candidate.getUserId()).isEmpty()) {
                        return null;
                    }
                    ParsedDocumentEntity current = repository.findByIdAndUserId(candidate.getId(), candidate.getUserId())
                            .orElse(null);
                    if (current == null || current.getObjectDeletedAt() != null
                            || !current.getUpdatedAt().isBefore(cutoff)
                            || current.getStatus() != candidate.getStatus()) {
                        return null;
                    }
                    // A committed rejection prevents an in-flight completion from accepting the object being deleted.
                    if (current.getStatus() == ParsedDocumentStatus.UPLOADING) {
                        current.reject();
                        repository.saveAndFlush(current);
                    }
                    return current.getObjectKey();
                });
                if (objectKey == null) {
                    continue;
                }
                assetStorage.deleteObject(objectKey);
                transactions.executeWithoutResult(status -> {
                    if (sources.findForUpdateByIdAndUserId(candidate.getSourceId(), candidate.getUserId()).isEmpty()) {
                        return;
                    }
                    repository.findByIdAndUserId(candidate.getId(), candidate.getUserId()).ifPresent(current -> {
                        current.markObjectDeleted();
                        repository.saveAndFlush(current);
                    });
                });
                purged++;
                log.info("PARSED_DOCUMENT_OBJECT_PURGED parsedDocumentId={} status={}",
                        candidate.getId(), candidate.getStatus());
            } catch (RuntimeException exception) {
                log.warn("PARSED_DOCUMENT_OBJECT_PURGE_FAILED parsedDocumentId={} errorType={}",
                        candidate.getId(), exception.getClass().getSimpleName());
            }
        }
        return purged;
    }
}
