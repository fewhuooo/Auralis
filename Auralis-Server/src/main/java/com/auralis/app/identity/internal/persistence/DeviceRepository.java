package com.auralis.app.identity.internal.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface DeviceRepository extends JpaRepository<DeviceEntity, UUID> {

    Optional<DeviceEntity> findByUserIdAndClientDeviceKey(UUID userId, String clientDeviceKey);

    Optional<DeviceEntity> findByIdAndUserId(UUID id, UUID userId);

    List<DeviceEntity> findAllByUserIdAndIdIn(UUID userId, Collection<UUID> ids);

    List<DeviceEntity> findAllByUserIdOrderByLastActiveAtDesc(UUID userId);
}
