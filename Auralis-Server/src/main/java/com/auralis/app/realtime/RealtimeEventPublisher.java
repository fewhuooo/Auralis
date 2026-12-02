package com.auralis.app.realtime;

import com.auralis.app.shared.domain.UserSessionsRevokedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

@Component
public class RealtimeEventPublisher {

    public static final int MAX_SUBSCRIBERS_PER_USER = 16;
    private static final Logger LOGGER = LoggerFactory.getLogger(RealtimeEventPublisher.class);

    private final ConcurrentHashMap<UUID, CopyOnWriteArrayList<Registration>> subscribers =
            new ConcurrentHashMap<>();

    public AutoCloseable subscribe(UUID userId, Consumer<RealtimeEventView> subscriber) {
        return subscribe(userId, null, subscriber, () -> {});
    }

    public AutoCloseable subscribe(
            UUID userId,
            UUID serverDeviceId,
            Consumer<RealtimeEventView> subscriber,
            Runnable disconnectAction) {
        Objects.requireNonNull(userId, "userId is required");
        Objects.requireNonNull(subscriber, "subscriber is required");
        Runnable safeDisconnect = disconnectAction == null ? () -> {} : disconnectAction;
        Registration registration = new Registration(serverDeviceId, subscriber, safeDisconnect);
        List<Registration> evicted = new ArrayList<>();
        subscribers.compute(userId, (ignored, existing) -> {
            evicted.clear();
            CopyOnWriteArrayList<Registration> list = existing == null ? new CopyOnWriteArrayList<>() : existing;
            while (list.size() >= MAX_SUBSCRIBERS_PER_USER) {
                evicted.add(list.remove(0));
            }
            list.add(registration);
            return list;
        });
        for (Registration removed : evicted) {
            safeRun(removed.disconnectAction);
        }
        return () -> subscribers.computeIfPresent(userId, (ignored, list) -> {
            list.remove(registration);
            return list.isEmpty() ? null : list;
        });
    }

    public void publish(UUID userId, RealtimeEventView event) {
        CopyOnWriteArrayList<Registration> list = subscribers.get(userId);
        if (list == null || list.isEmpty()) {
            return;
        }
        for (Registration registration : list) {
            try {
                registration.subscriber.accept(event);
            } catch (RuntimeException exception) {
                LOGGER.warn("Realtime subscriber delivery failed for userId={}", userId, exception);
            }
        }
    }

    public void disconnect(UUID userId, UserSessionsRevokedEvent.Scope scope, UUID deviceId) {
        if (userId == null || scope == null) {
            return;
        }
        List<Registration> disconnected = new ArrayList<>();
        subscribers.computeIfPresent(userId, (ignored, list) -> {
            disconnected.clear();
            for (Registration registration : list) {
                if (matchesDisconnect(registration, scope, deviceId)) {
                    disconnected.add(registration);
                }
            }
            if (!disconnected.isEmpty()) {
                list.removeAll(disconnected);
            }
            return list.isEmpty() ? null : list;
        });
        for (Registration registration : disconnected) {
            safeRun(registration.disconnectAction);
        }
    }

    private static boolean matchesDisconnect(
            Registration registration,
            UserSessionsRevokedEvent.Scope scope,
            UUID deviceId) {
        return switch (scope) {
            case ALL_DEVICES -> true;
            case SINGLE_DEVICE -> deviceId != null && deviceId.equals(registration.serverDeviceId);
            case OTHER_DEVICES -> registration.serverDeviceId != null
                    && !registration.serverDeviceId.equals(deviceId);
        };
    }

    private static void safeRun(Runnable action) {
        try {
            action.run();
        } catch (RuntimeException exception) {
            LOGGER.warn("Realtime disconnect callback failed", exception);
        }
    }

    private static final class Registration {
        private final UUID serverDeviceId;
        private final Consumer<RealtimeEventView> subscriber;
        private final Runnable disconnectAction;

        private Registration(UUID serverDeviceId, Consumer<RealtimeEventView> subscriber, Runnable disconnectAction) {
            this.serverDeviceId = serverDeviceId;
            this.subscriber = subscriber;
            this.disconnectAction = disconnectAction;
        }
    }
}
