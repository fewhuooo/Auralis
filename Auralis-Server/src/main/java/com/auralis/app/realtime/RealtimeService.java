package com.auralis.app.realtime;

import com.auralis.app.identity.IdentityService;
import com.auralis.app.realtime.internal.persistence.RealtimeTicketEntity;
import com.auralis.app.realtime.internal.persistence.RealtimeTicketRepository;
import com.auralis.app.shared.error.DomainException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;

@Service
public class RealtimeService {
    private static final Duration TICKET_TTL = Duration.ofMinutes(5);
    private final RealtimeTicketRepository ticketRepository;
    private final IdentityService identityService;
    private final Clock clock;
    private final SecureRandom secureRandom = new SecureRandom();

    public RealtimeService(RealtimeTicketRepository ticketRepository, IdentityService identityService, Clock clock) {
        this.ticketRepository = ticketRepository;
        this.identityService = identityService;
        this.clock = clock;
    }

    @Transactional
    public RealtimeTicket issue(UUID userId, UUID serverDeviceId) {
        identityService.requireActiveDevice(userId, serverDeviceId);
        byte[] rawBytes = new byte[32];
        secureRandom.nextBytes(rawBytes);
        String raw = Base64.getUrlEncoder().withoutPadding().encodeToString(rawBytes);
        Instant expiresAt = clock.instant().plus(TICKET_TTL);
        ticketRepository.save(new RealtimeTicketEntity(UUID.randomUUID(), userId, serverDeviceId, hash(raw), expiresAt));
        return new RealtimeTicket(raw, expiresAt, "/ws/events?ticket=" + raw);
    }

    @Transactional
    public RealtimeSubscription consume(UUID userId, String rawTicket) {
        return consumeInternal(userId, rawTicket);
    }

    @Transactional
    public RealtimeSubscription consume(String rawTicket) {
        return consumeInternal(null, rawTicket);
    }

    @Scheduled(fixedDelay = 3_600_000L)
    @Transactional
    public int purgeExpiredTickets() {
        return ticketRepository.purgeExpiredOrConsumedBefore(clock.instant().minus(Duration.ofHours(1)));
    }

    public boolean isSubscriptionActive(RealtimeSubscription subscription) {
        if (subscription == null) {
            return false;
        }
        try {
            identityService.requireActiveDevice(subscription.userId(), subscription.serverDeviceId());
            return true;
        } catch (RuntimeException exception) {
            return false;
        }
    }

    private RealtimeSubscription consumeInternal(UUID expectedUserId, String rawTicket) {
        if (rawTicket == null || rawTicket.isBlank()) {
            throw invalidTicket();
        }
        RealtimeTicketEntity ticket = ticketRepository.findByTicketHash(hash(rawTicket))
                .orElseThrow(this::invalidTicket);
        Instant now = clock.instant();
        if ((expectedUserId != null && !ticket.getUserId().equals(expectedUserId))
                || ticket.getConsumedAt() != null
                || !ticket.getExpiresAt().isAfter(now)) {
            throw invalidTicket();
        }
        try {
            identityService.requireActiveDevice(ticket.getUserId(), ticket.getServerDeviceId());
        } catch (RuntimeException exception) {
            throw invalidTicket();
        }
        ticket.consume(now);
        ticketRepository.saveAndFlush(ticket);
        return new RealtimeSubscription(ticket.getUserId(), ticket.getServerDeviceId());
    }

    public String hashForStorage(String rawTicket) {
        return hash(rawTicket);
    }

    private DomainException invalidTicket() {
        return new DomainException("UNAUTHENTICATED", "Realtime ticket is invalid");
    }

    private String hash(String raw) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder(64);
            for (byte value : digest) {
                result.append(String.format("%02x", value));
            }
            return result.toString();
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }
}
