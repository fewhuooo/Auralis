package com.auralis.app.realtime;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PingMessage;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Predicate;

public class RealtimeWebSocketHandler implements WebSocketHandler {

    private static final Logger LOGGER = LoggerFactory.getLogger(RealtimeWebSocketHandler.class);
    private static final int MAX_PENDING_MESSAGES_PER_SESSION = 64;
    private static final long HEARTBEAT_INTERVAL_SECONDS = 30L;
    private static final String CLOSE_ATTR = RealtimeWebSocketHandler.class.getName() + ".close";
    private static final String SENDER_ATTR = RealtimeWebSocketHandler.class.getName() + ".sender";

    private final RealtimeEventPublisher publisher;
    private final ObjectMapper objectMapper;
    private final Predicate<RealtimeSubscription> activeSubscriptionCheck;
    private final ConcurrentHashMap<String, SessionSender> activeSenders = new ConcurrentHashMap<>();
    private final ThreadPoolExecutor sendExecutor;
    private final ScheduledExecutorService pingScheduler;

    public RealtimeWebSocketHandler(
            RealtimeEventPublisher publisher,
            ObjectMapper objectMapper,
            Predicate<RealtimeSubscription> activeSubscriptionCheck) {
        this.publisher = publisher;
        this.objectMapper = objectMapper;
        this.activeSubscriptionCheck = activeSubscriptionCheck == null ? subscription -> true : activeSubscriptionCheck;
        this.sendExecutor = new ThreadPoolExecutor(
                2,
                8,
                60L,
                TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(256),
                daemonThreadFactory("realtime-ws-send-"),
                new ThreadPoolExecutor.AbortPolicy());
        this.pingScheduler = Executors.newSingleThreadScheduledExecutor(
                daemonThreadFactory("realtime-ws-ping-"));
        this.pingScheduler.scheduleWithFixedDelay(
                this::sendHeartbeats,
                HEARTBEAT_INTERVAL_SECONDS,
                HEARTBEAT_INTERVAL_SECONDS,
                TimeUnit.SECONDS);
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        RealtimeSubscription subscription = subscription(session);
        SessionSender sender = new SessionSender(session);
        activeSenders.put(session.getId(), sender);
        session.getAttributes().put(SENDER_ATTR, sender);
        AutoCloseable closeHandle = publisher.subscribe(
                subscription.userId(),
                subscription.serverDeviceId(),
                event -> enqueue(sender, event),
                () -> closeRevoked(session));
        session.getAttributes().put(CLOSE_ATTR, closeHandle);
        if (!activeSubscriptionCheck.test(subscription)) {
            closeRevoked(session);
        }
    }

    @Override
    public void handleMessage(WebSocketSession session, WebSocketMessage<?> message) {
        // Realtime is a notification channel; clients fetch business data through REST.
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        cleanupSession(session);
        closeQuietly(session, CloseStatus.SERVER_ERROR);
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus closeStatus) {
        cleanupSession(session);
    }

    @Override
    public boolean supportsPartialMessages() {
        return false;
    }

    public void shutdown() {
        pingScheduler.shutdownNow();
        sendExecutor.shutdownNow();
        activeSenders.clear();
    }

    private RealtimeSubscription subscription(WebSocketSession session) {
        Object value = session.getAttributes().get(RealtimeWebSocketHandshakeInterceptor.SUBSCRIPTION_ATTRIBUTE);
        if (value instanceof RealtimeSubscription result) {
            return result;
        }
        throw new IllegalStateException("Missing realtime subscription");
    }

    private void enqueue(SessionSender sender, RealtimeEventView event) {
        String serialized;
        try {
            serialized = objectMapper.writeValueAsString(event);
        } catch (JacksonException exception) {
            LOGGER.warn("Failed to serialize realtime event", exception);
            return;
        }
        if (sender.enqueue(serialized)) {
            scheduleDrain(sender);
        }
    }

    private void scheduleDrain(SessionSender sender) {
        try {
            sendExecutor.execute(sender::drain);
        } catch (RejectedExecutionException exception) {
            sender.clearAndStop();
            closeQuietly(sender.session, CloseStatus.SERVER_ERROR);
        }
    }

    private void sendHeartbeats() {
        for (SessionSender sender : activeSenders.values()) {
            if (!sender.session.isOpen()) {
                continue;
            }
            try {
                synchronized (sender.session) {
                    if (sender.session.isOpen()) {
                        sender.session.sendMessage(new PingMessage());
                    }
                }
            } catch (IOException | RuntimeException exception) {
                closeQuietly(sender.session, CloseStatus.SERVER_ERROR);
            }
        }
    }

    private void closeRevoked(WebSocketSession session) {
        cleanupSession(session);
        closeQuietly(session, CloseStatus.POLICY_VIOLATION);
    }

    private void cleanupSession(WebSocketSession session) {
        activeSenders.remove(session.getId());
        Object senderValue = session.getAttributes().remove(SENDER_ATTR);
        if (senderValue instanceof SessionSender sender) {
            sender.clearAndStop();
        }
        closeSubscription(session);
    }

    private void closeSubscription(WebSocketSession session) {
        Object value = session.getAttributes().remove(CLOSE_ATTR);
        if (value instanceof AutoCloseable closeHandle) {
            try {
                closeHandle.close();
            } catch (Exception ignored) {
                // Cleanup must not mask the websocket close.
            }
        }
    }

    private static void closeQuietly(WebSocketSession session, CloseStatus status) {
        try {
            synchronized (session) {
                if (session.isOpen()) {
                    session.close(status);
                }
            }
        } catch (IOException | RuntimeException ignored) {
            // The transport is already unavailable.
        }
    }

    private static ThreadFactory daemonThreadFactory(String prefix) {
        AtomicInteger sequence = new AtomicInteger();
        return task -> {
            Thread thread = new Thread(task, prefix + sequence.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
    }

    private static final class SessionSender {
        private final WebSocketSession session;
        private final Deque<String> queue = new ArrayDeque<>();
        private boolean draining;

        private SessionSender(WebSocketSession session) {
            this.session = session;
        }

        private synchronized boolean enqueue(String payload) {
            if (!session.isOpen()) {
                return false;
            }
            while (queue.size() >= MAX_PENDING_MESSAGES_PER_SESSION) {
                queue.removeFirst();
            }
            queue.addLast(payload);
            if (draining) {
                return false;
            }
            draining = true;
            return true;
        }

        private synchronized void clearAndStop() {
            queue.clear();
            draining = false;
        }

        private void drain() {
            while (true) {
                String payload;
                synchronized (this) {
                    if (!session.isOpen() || queue.isEmpty()) {
                        draining = false;
                        return;
                    }
                    payload = queue.removeFirst();
                }
                try {
                    synchronized (session) {
                        if (!session.isOpen()) {
                            clearAndStop();
                            return;
                        }
                        session.sendMessage(new TextMessage(payload));
                    }
                } catch (IOException | RuntimeException exception) {
                    clearAndStop();
                    closeQuietly(session, CloseStatus.SERVER_ERROR);
                    return;
                }
            }
        }
    }
}
