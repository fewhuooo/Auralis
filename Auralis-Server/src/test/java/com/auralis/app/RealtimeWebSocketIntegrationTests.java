package com.auralis.app;

import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.realtime.RealtimeEventPublisher;
import com.auralis.app.realtime.RealtimeEventType;
import com.auralis.app.realtime.RealtimeEventView;
import com.auralis.app.realtime.RealtimeService;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest(classes = AuralisApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class RealtimeWebSocketIntegrationTests {

    @LocalServerPort
    private int port;

    @Autowired
    private IdentityService identityService;

    @Autowired
    private RealtimeService realtimeService;

    @Autowired
    private RealtimeEventPublisher realtimeEventPublisher;

    @Test
    void issuedTicketCompletesWebSocketHandshakeWithoutBearerHeader() throws Exception {
        var owner = AuthTestAccounts.register(identityService, "realtime-websocket@example.com",
                "correct horse battery staple",
                new DeviceCommand("realtime-websocket-device", "Test", DevicePlatform.WEB));
        String ticket = realtimeService.issue(owner.user().id(), owner.serverDeviceId()).ticket();
        OpenListener listener = new OpenListener();

        WebSocket socket = HttpClient.newHttpClient()
                .newWebSocketBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .buildAsync(URI.create("ws://127.0.0.1:" + port + "/ws/events?ticket=" + ticket), listener)
                .get(10, TimeUnit.SECONDS);

        listener.opened.get(5, TimeUnit.SECONDS);
        assertThat(socket.isInputClosed()).isFalse();
        socket.sendClose(WebSocket.NORMAL_CLOSURE, "test complete").get(5, TimeUnit.SECONDS);
    }

    @Test
    void enforcesAllowedOriginsAndDisconnectsOpenSocketOnSessionRevocation() throws Exception {
        var owner = AuthTestAccounts.register(identityService, "realtime-origin@example.com",
                "correct horse battery staple",
                new DeviceCommand("realtime-origin-device", "Test", DevicePlatform.WEB));
        String rejectedTicket = realtimeService.issue(owner.user().id(), owner.serverDeviceId()).ticket();

        assertThatThrownBy(() -> HttpClient.newHttpClient()
                .newWebSocketBuilder()
                .header("Origin", "https://evil.example")
                .connectTimeout(Duration.ofSeconds(5))
                .buildAsync(URI.create("ws://127.0.0.1:" + port + "/ws/events?ticket=" + rejectedTicket), new OpenListener())
                .get(10, TimeUnit.SECONDS))
                .isInstanceOf(Exception.class);

        String validTicket = realtimeService.issue(owner.user().id(), owner.serverDeviceId()).ticket();
        OpenListener listener = new OpenListener();
        WebSocket socket = HttpClient.newHttpClient()
                .newWebSocketBuilder()
                .header("Origin", "http://localhost:5173")
                .connectTimeout(Duration.ofSeconds(5))
                .buildAsync(URI.create("ws://127.0.0.1:" + port + "/ws/events?ticket=" + validTicket), listener)
                .get(10, TimeUnit.SECONDS);
        listener.opened.get(5, TimeUnit.SECONDS);

        RealtimeEventView sampleEvent = new RealtimeEventView(
                RealtimeEventType.SYNC_CHANGED, "SUBJECT", UUID.randomUUID(), 1L, Instant.now());
        Awaitility.await().atMost(Duration.ofSeconds(5)).pollInterval(Duration.ofMillis(50))
                .until(() -> {
                    realtimeEventPublisher.publish(owner.user().id(), sampleEvent);
                    return listener.firstMessage.isDone();
                });
        assertThat(listener.firstMessage.get(5, TimeUnit.SECONDS)).contains("SYNC_CHANGED");

        identityService.logout(owner.user().id(), owner.sessionId());
        Integer closeCode = listener.closedStatus.get(5, TimeUnit.SECONDS);
        assertThat(closeCode).isEqualTo(1008);
        assertThat(socket.isOutputClosed() || socket.isInputClosed()).isTrue();
    }

    private static final class OpenListener implements WebSocket.Listener {
        private final CompletableFuture<Void> opened = new CompletableFuture<>();
        private final CompletableFuture<String> firstMessage = new CompletableFuture<>();
        private final CompletableFuture<Integer> closedStatus = new CompletableFuture<>();
        private final StringBuilder buffer = new StringBuilder();

        @Override
        public void onOpen(WebSocket webSocket) {
            opened.complete(null);
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            buffer.append(data);
            if (last) {
                firstMessage.complete(buffer.toString());
            }
            webSocket.request(1);
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            closedStatus.complete(statusCode);
            return CompletableFuture.completedFuture(null);
        }
    }
}
