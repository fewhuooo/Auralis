package com.auralis.app.shared.domain;

import java.util.UUID;

/** Published when one or all active sessions/devices for a user are revoked. */
public record UserSessionsRevokedEvent(UUID userId, Scope scope, UUID deviceId) {
    public enum Scope { ALL_DEVICES, SINGLE_DEVICE, OTHER_DEVICES }
}
