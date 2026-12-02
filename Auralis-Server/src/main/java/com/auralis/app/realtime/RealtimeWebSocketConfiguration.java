package com.auralis.app.realtime;

import com.auralis.app.shared.config.AuralisProperties;
import jakarta.annotation.PreDestroy;
import tools.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

import java.util.Arrays;

@Configuration(proxyBeanMethods = false)
@EnableWebSocket
public class RealtimeWebSocketConfiguration implements WebSocketConfigurer {
    private final RealtimeService realtimeService;
    private final RealtimeEventPublisher publisher;
    private final ObjectMapper objectMapper;
    private final AuralisProperties properties;
    private volatile RealtimeWebSocketHandler handler;

    public RealtimeWebSocketConfiguration(RealtimeService realtimeService,
                                          RealtimeEventPublisher publisher,
                                          ObjectMapper objectMapper,
                                          AuralisProperties properties) {
        this.realtimeService = realtimeService;
        this.publisher = publisher;
        this.objectMapper = objectMapper;
        this.properties = properties;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        RealtimeWebSocketHandler wsHandler = new RealtimeWebSocketHandler(
                publisher, objectMapper, realtimeService::isSubscriptionActive);
        this.handler = wsHandler;
        String[] allowedOrigins = Arrays.stream(properties.api().allowedOrigins().split(","))
                .map(String::trim)
                .filter(origin -> !origin.isBlank())
                .toArray(String[]::new);
        registry.addHandler(wsHandler, "/ws/events")
                .addInterceptors(new RealtimeWebSocketHandshakeInterceptor(realtimeService))
                .setAllowedOriginPatterns(allowedOrigins);
    }

    @PreDestroy
    void shutdownHandler() {
        RealtimeWebSocketHandler current = this.handler;
        if (current != null) {
            current.shutdown();
        }
    }
}
