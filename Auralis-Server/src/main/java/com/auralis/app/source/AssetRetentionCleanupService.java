package com.auralis.app.source;

import com.auralis.app.source.internal.persistence.AssetEntity;
import com.auralis.app.source.internal.persistence.AssetRepository;
import com.auralis.app.source.internal.persistence.SourceRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Removes binary objects after the Source soft-delete recovery window.
 * Database rows remain auditable because sources and assets are referenced by
 * knowledge blocks and the relational schema intentionally uses RESTRICT FKs.
 */
@Service
public class AssetRetentionCleanupService {

    private static final Logger log = LoggerFactory.getLogger(AssetRetentionCleanupService.class);
    private static final long DEFAULT_RETENTION_DAYS = 30L;
    private static final long DEFAULT_UPLOAD_TIMEOUT_HOURS = 24L;

    private final SourceRepository sourceRepository;
    private final AssetRepository assetRepository;
    private final AssetStoragePort assetStorage;
    private final Clock clock;
    private final TransactionTemplate assetTransactionTemplate;
    private final long retentionDays;
    private final long uploadTimeoutHours;
    private final Counter purgedObjects;
    private final Counter cleanupFailures;

    public AssetRetentionCleanupService(
            SourceRepository sourceRepository,
            AssetRepository assetRepository,
            AssetStoragePort assetStorage,
            Clock clock,
            MeterRegistry meterRegistry,
            PlatformTransactionManager transactionManager,
            @Value("${auralis.upload.asset-retention-days:30}") long retentionDays,
            @Value("${auralis.upload.asset-upload-timeout-hours:24}") long uploadTimeoutHours) {
        this.sourceRepository = sourceRepository;
        this.assetRepository = assetRepository;
        this.assetStorage = assetStorage;
        this.clock = clock;
        this.assetTransactionTemplate = new TransactionTemplate(transactionManager);
        this.assetTransactionTemplate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.retentionDays = retentionDays > 0 ? retentionDays : DEFAULT_RETENTION_DAYS;
        this.uploadTimeoutHours = uploadTimeoutHours > 0 ? uploadTimeoutHours : DEFAULT_UPLOAD_TIMEOUT_HOURS;
        this.purgedObjects = Counter.builder("auralis.asset.retention.purged_objects")
                .description("MinIO objects removed after Source retention")
                .register(meterRegistry);
        this.cleanupFailures = Counter.builder("auralis.asset.retention.cleanup_failures")
                .description("Asset retention cleanup failures")
                .register(meterRegistry);
    }

    public long purgeExpired(Instant cutoff) {
        long purged = 0;
        Set<OwnerAssetKey> processedAssets = new HashSet<>();
        for (AssetEntity candidate : assetRepository.findRetentionExpiredCandidateAssets(cutoff)) {
            if (!processedAssets.add(new OwnerAssetKey(candidate.getUserId(), candidate.getId()))) {
                continue;
            }
            if (deleteAssetCandidate(
                    candidate.getUserId(),
                    candidate.getId(),
                    () -> claimRetentionDeletion(candidate.getUserId(), candidate.getId(), cutoff),
                    "ASSET_RETENTION_PURGED")) {
                purged++;
            }
        }
        purgedObjects.increment(purged);
        return purged;
    }

    public long purgeUnreferencedOrphans(Instant readyCutoff, Instant uploadCutoff) {
        long purged = 0;
        Set<OwnerAssetKey> processedAssets = new HashSet<>();
        purged += purgeOrphanBucket(
                List.of(AssetUploadStatus.UPLOADING, AssetUploadStatus.FAILED, AssetUploadStatus.ORPHANED),
                uploadCutoff,
                processedAssets);
        purged += purgeOrphanBucket(List.of(AssetUploadStatus.READY), readyCutoff, processedAssets);
        purgedObjects.increment(purged);
        return purged;
    }

    @Scheduled(
            fixedDelayString = "${auralis.upload.asset-cleanup-delay-millis:3600000}",
            initialDelayString = "${auralis.upload.asset-cleanup-initial-delay-millis:60000}")
    public void scheduledPurgeExpired() {
        Instant now = clock.instant();
        Instant retentionCutoff = now.minus(Duration.ofDays(retentionDays));
        Instant uploadCutoff = now.minus(Duration.ofHours(uploadTimeoutHours));
        purgeExpired(retentionCutoff);
        purgeUnreferencedOrphans(retentionCutoff, uploadCutoff);
    }

    private long purgeOrphanBucket(
            Collection<AssetUploadStatus> statuses,
            Instant cutoff,
            Set<OwnerAssetKey> processedAssets) {
        long purged = 0;
        for (AssetEntity candidate : assetRepository.findUnreferencedOrphanCandidates(statuses, cutoff)) {
            if (!processedAssets.add(new OwnerAssetKey(candidate.getUserId(), candidate.getId()))) {
                continue;
            }
            if (deleteAssetCandidate(
                    candidate.getUserId(),
                    candidate.getId(),
                    () -> claimOrphanDeletion(candidate.getUserId(), candidate.getId(), statuses, cutoff),
                    "ASSET_ORPHAN_PURGED")) {
                purged++;
            }
        }
        return purged;
    }

    private boolean deleteAssetCandidate(
            UUID userId,
            UUID assetId,
            java.util.function.Supplier<String> claimer,
            String eventName) {
        try {
            String objectKey = claimer.get();
            if (objectKey == null) {
                return false;
            }
            assetStorage.deleteObject(objectKey);
            markObjectDeleted(userId, assetId);
            log.info("{} assetId={} objectKey={}", eventName, assetId, objectKey);
            return true;
        } catch (RuntimeException exception) {
            cleanupFailures.increment();
            log.warn("ASSET_RETENTION_CLEANUP_FAILED assetId={} errorType={} message={}",
                    assetId, exception.getClass().getSimpleName(), exception.getMessage());
            return false;
        }
    }

    private String claimRetentionDeletion(UUID userId, UUID assetId, Instant cutoff) {
        return assetTransactionTemplate.execute(status -> {
            AssetEntity asset = assetRepository.findForUpdateByIdAndUserId(assetId, userId).orElse(null);
            if (asset == null
                    || asset.getObjectDeletedAt() != null
                    || sourceRepository.existsByAssetIdAndDeletedAtIsNull(asset.getId())
                    || sourceRepository.existsByAssetIdAndDeletedAtAfter(asset.getId(), cutoff)) {
                return null;
            }
            if (asset.getUploadStatus() != AssetUploadStatus.ORPHANED) {
                asset.markOrphaned();
                assetRepository.saveAndFlush(asset);
            }
            return asset.getObjectKey();
        });
    }

    private String claimOrphanDeletion(
            UUID userId,
            UUID assetId,
            Collection<AssetUploadStatus> statuses,
            Instant cutoff) {
        return assetTransactionTemplate.execute(status -> {
            AssetEntity asset = assetRepository.findForUpdateByIdAndUserId(assetId, userId).orElse(null);
            if (asset == null
                    || asset.getObjectDeletedAt() != null
                    || !statuses.contains(asset.getUploadStatus())
                    || asset.getUpdatedAt() == null
                    || !asset.getUpdatedAt().isBefore(cutoff)
                    || sourceRepository.existsByAssetId(asset.getId())) {
                return null;
            }
            if (asset.getUploadStatus() != AssetUploadStatus.ORPHANED) {
                asset.markOrphaned();
                assetRepository.saveAndFlush(asset);
            }
            return asset.getObjectKey();
        });
    }

    private void markObjectDeleted(UUID userId, UUID assetId) {
        assetTransactionTemplate.executeWithoutResult(status ->
                assetRepository.findForUpdateByIdAndUserId(assetId, userId).ifPresent(asset -> {
                    if (asset.getObjectDeletedAt() == null) {
                        asset.markObjectDeleted();
                        assetRepository.saveAndFlush(asset);
                    }
                }));
    }

    private record OwnerAssetKey(UUID userId, UUID assetId) {
    }
}
