package com.auralis.app.identity.internal.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface DeviceRepository extends JpaRepository<DeviceEntity, UUID> {

    Optional<DeviceEntity> findByUserIdAndClientDeviceKey(UUID userId, String clientDeviceKey);

    Optional<DeviceEntity> findByIdAndUserId(UUID id, UUID userId);

    List<DeviceEntity> findAllByUserIdAndIdIn(UUID userId, Collection<UUID> ids);

    List<DeviceEntity> findAllByUserIdOrderByLastActiveAtDesc(UUID userId);

    @Modifying(flushAutomatically = true)
    @Query("update DeviceEntity device set device.revokedAt = :revokedAt "
            + "where device.userId = :userId and device.id <> :currentDeviceId and device.revokedAt is null")
    int revokeOtherDevices(@Param("userId") UUID userId, @Param("currentDeviceId") UUID currentDeviceId,
                           @Param("revokedAt") Instant revokedAt);

    @Modifying(flushAutomatically = true)
    @Query("update DeviceEntity device set device.revokedAt = :revokedAt "
            + "where device.userId = :userId and device.revokedAt is null")
    int revokeAllForUser(@Param("userId") UUID userId, @Param("revokedAt") Instant revokedAt);
}
