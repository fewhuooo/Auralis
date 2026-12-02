package com.auralis.app.realtime.internal.persistence;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface RealtimeTicketRepository extends JpaRepository<RealtimeTicketEntity, UUID> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<RealtimeTicketEntity> findByTicketHash(String ticketHash);

    @Modifying
    @Query("delete from RealtimeTicketEntity ticket where ticket.expiresAt < :cutoff "
            + "or (ticket.consumedAt is not null and ticket.consumedAt < :cutoff)")
    int purgeExpiredOrConsumedBefore(@Param("cutoff") Instant cutoff);
}
