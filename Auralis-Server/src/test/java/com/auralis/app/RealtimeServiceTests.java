package com.auralis.app;

import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.realtime.RealtimeEventPublisher;
import com.auralis.app.realtime.RealtimeEventType;
import com.auralis.app.realtime.RealtimeService;
import com.auralis.app.realtime.RealtimeEventView;
import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class RealtimeServiceTests {

    @Autowired
    private RealtimeService realtimeService;

    @Autowired
    private RealtimeEventPublisher eventPublisher;

    @Autowired
    private IdentityService identityService;

    @Autowired
    private SubjectService subjectService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void ticketIsUserBoundSingleUseAndEventsDoNotCrossUsers() {
        AuthResult owner = AuthTestAccounts.register(identityService, "realtime-owner@example.com", "correct horse battery staple", new DeviceCommand("realtime-device", "Test", DevicePlatform.WEB));
        UUID userId = owner.user().id();
        UUID otherUserId = UUID.randomUUID();
        String rawTicket = realtimeService.issue(userId, owner.serverDeviceId()).ticket();

        assertThatThrownBy(() -> realtimeService.consume(otherUserId, rawTicket))
                .isInstanceOf(RuntimeException.class);
        assertThat(realtimeService.consume(userId, rawTicket).userId()).isEqualTo(userId);
        assertThatThrownBy(() -> realtimeService.consume(userId, rawTicket))
                .isInstanceOf(RuntimeException.class);
    }

    @Test
    void publisherFansOutOnlyToSameUser() {
        var first = new CopyOnWriteArrayList<RealtimeEventView>();
        var second = new CopyOnWriteArrayList<RealtimeEventView>();
        UUID firstUser = UUID.randomUUID();
        UUID secondUser = UUID.randomUUID();
        AutoCloseable firstSubscription = eventPublisher.subscribe(firstUser, first::add);
        AutoCloseable secondSubscription = eventPublisher.subscribe(secondUser, second::add);
        var event = new RealtimeEventView(RealtimeEventType.REVIEW_UPDATED, "KNOWLEDGE_BLOCK",
                UUID.randomUUID(), 1L, Instant.parse("2026-08-13T00:00:00Z"));

        eventPublisher.publish(firstUser, event);
        assertThat(first).containsExactly(event);
        assertThat(second).isEmpty();
        try {
            firstSubscription.close();
            secondSubscription.close();
        } catch (Exception ignored) {
        }
    }

    @Test
    void committedDomainWritePublishesRealtimeEvent() {
        AuthResult owner = AuthTestAccounts.register(identityService, "realtime-domain@example.com", "correct horse battery staple", new DeviceCommand("realtime-domain-device", "Test", DevicePlatform.WEB));
        var events = new CopyOnWriteArrayList<RealtimeEventView>();
        AutoCloseable subscription = eventPublisher.subscribe(owner.user().id(), events::add);

        try {
            var subject = subjectService.create(owner.user().id(), new SubjectCommand(
                    "Realtime subject", null, null, "001"));

            assertThat(events).anySatisfy(event -> {
                assertThat(event.type()).isEqualTo(RealtimeEventType.SYNC_CHANGED);
                assertThat(event.resourceType()).isEqualTo("SUBJECT");
                assertThat(event.resourceId()).isEqualTo(subject.id());
            });
        } finally {
            try {
                subscription.close();
            } catch (Exception ignored) {
            }
        }
    }

    @Test
    void consumeRejectsRevokedDeviceOrDisabledUserAndPurgeDeletesOldTickets() {
        AuthResult owner = AuthTestAccounts.register(identityService, "realtime-revoked@example.com",
                "correct horse battery staple", new DeviceCommand("realtime-dev-1", "Dev 1", DevicePlatform.WEB));
        AuthResult secondDevice = identityService.login(owner.user().username(), "correct horse battery staple",
                new DeviceCommand("realtime-dev-2", "Dev 2", DevicePlatform.WINDOWS));
        String revokedTicket = realtimeService.issue(owner.user().id(), secondDevice.serverDeviceId()).ticket();
        identityService.revokeSession(owner.user().id(), secondDevice.sessionId());

        assertThatThrownBy(() -> realtimeService.consume(revokedTicket))
                .isInstanceOf(DomainException.class)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("UNAUTHENTICATED");

        String activeTicket = realtimeService.issue(owner.user().id(), owner.serverDeviceId()).ticket();
        identityService.requestAccountDeletion(owner.user().id(), "correct horse battery staple");
        assertThatThrownBy(() -> realtimeService.consume(activeTicket))
                .isInstanceOf(DomainException.class)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("UNAUTHENTICATED");

        OffsetDateTime staleTime = OffsetDateTime.ofInstant(Instant.now().minusSeconds(7200), ZoneOffset.UTC);
        jdbcTemplate.update(
                "update realtime_tickets set expires_at = ? where user_id = ?",
                staleTime, owner.user().id());
        assertThat(realtimeService.purgeExpiredTickets()).isGreaterThanOrEqualTo(2);
    }

    @Test
    void publisherIsolatesFailingSubscribersEnforcesPerUserCapAndHandlesConcurrentSubscribe() throws Exception {
        UUID userId = UUID.randomUUID();
        var delivered = new CopyOnWriteArrayList<RealtimeEventView>();
        AutoCloseable failing = eventPublisher.subscribe(userId, event -> {
            throw new IllegalStateException("broken transport");
        });
        AutoCloseable healthy = eventPublisher.subscribe(userId, delivered::add);
        var sample = new RealtimeEventView(RealtimeEventType.SYNC_CHANGED, "TASK",
                UUID.randomUUID(), 2L, Instant.parse("2026-08-13T00:00:00Z"));
        try {
            eventPublisher.publish(userId, sample);
            assertThat(delivered).containsExactly(sample);
        } finally {
            failing.close();
            healthy.close();
        }

        UUID cappedUser = UUID.randomUUID();
        AtomicInteger evictedCount = new AtomicInteger();
        List<AutoCloseable> handles = new ArrayList<>();
        try {
            for (int i = 0; i < RealtimeEventPublisher.MAX_SUBSCRIBERS_PER_USER + 2; i++) {
                handles.add(eventPublisher.subscribe(
                        cappedUser, UUID.randomUUID(), event -> {}, evictedCount::incrementAndGet));
            }
            assertThat(evictedCount.get()).isEqualTo(2);
        } finally {
            for (AutoCloseable handle : handles) {
                handle.close();
            }
        }

        UUID concurrentUser = UUID.randomUUID();
        CountDownLatch start = new CountDownLatch(1);
        var survivorEvents = new CopyOnWriteArrayList<RealtimeEventView>();
        AutoCloseable survivor = eventPublisher.subscribe(concurrentUser, survivorEvents::add);
        try (ExecutorService executor = Executors.newFixedThreadPool(4)) {
            List<Future<?>> futures = new ArrayList<>();
            for (int t = 0; t < 4; t++) {
                futures.add(executor.submit(() -> {
                    start.await(2, TimeUnit.SECONDS);
                    for (int i = 0; i < 50; i++) {
                        try (AutoCloseable sub = eventPublisher.subscribe(concurrentUser, event -> {})) {
                            eventPublisher.publish(concurrentUser, sample);
                        }
                    }
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> future : futures) {
                future.get(10, TimeUnit.SECONDS);
            }
        }
        try {
            int before = survivorEvents.size();
            eventPublisher.publish(concurrentUser, sample);
            assertThat(survivorEvents.size()).isEqualTo(before + 1);
        } finally {
            survivor.close();
        }
    }
}
