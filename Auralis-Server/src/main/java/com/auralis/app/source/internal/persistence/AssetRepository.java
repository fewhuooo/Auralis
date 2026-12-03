package com.auralis.app.source.internal.persistence;

import com.auralis.app.source.AssetUploadStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Collection;
import java.util.UUID;

public interface AssetRepository extends JpaRepository<AssetEntity, UUID> {

    Optional<AssetEntity> findByIdAndUserId(UUID id, UUID userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select asset from AssetEntity asset where asset.id = :id and asset.userId = :userId")
    Optional<AssetEntity> findForUpdateByIdAndUserId(
            @Param("id") UUID id, @Param("userId") UUID userId);

    java.util.List<AssetEntity> findAllByUserIdAndIdIn(UUID userId, Collection<UUID> ids);

    Optional<AssetEntity> findByUserIdAndClientImportId(UUID userId, UUID clientImportId);

    Optional<AssetEntity> findByIdAndUserIdAndUploadStatus(
            UUID id, UUID userId, AssetUploadStatus uploadStatus);

    @Query("""
            select asset from AssetEntity asset
            where asset.objectDeletedAt is null
              and exists (
                select 1 from SourceEntity source
                where source.assetId = asset.id
                  and source.userId = asset.userId
                  and source.deletedAt is not null
                  and source.deletedAt < :cutoff
              )
              and not exists (
                select 1 from SourceEntity source
                where source.assetId = asset.id
                  and source.userId = asset.userId
                  and (source.deletedAt is null or source.deletedAt >= :cutoff)
              )
            """)
    List<AssetEntity> findRetentionExpiredCandidateAssets(@Param("cutoff") Instant cutoff);

    @Query("""
            select asset from AssetEntity asset
            where asset.objectDeletedAt is null
              and asset.uploadStatus in :statuses
              and asset.updatedAt < :cutoff
              and not exists (
                select 1 from SourceEntity source
                where source.assetId = asset.id
              )
            """)
    List<AssetEntity> findUnreferencedOrphanCandidates(
            @Param("statuses") Collection<AssetUploadStatus> statuses,
            @Param("cutoff") Instant cutoff);
}
