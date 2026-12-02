package com.auralis.app.identity.internal.security;

import com.auralis.app.shared.security.AuthenticatedUser;
import com.auralis.app.identity.UserStatus;
import com.auralis.app.identity.internal.persistence.DeviceRepository;
import com.auralis.app.identity.internal.persistence.RefreshSessionRepository;
import com.auralis.app.identity.internal.persistence.UserRepository;
import org.springframework.core.convert.converter.Converter;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.stereotype.Component;

import java.util.UUID;

@Component
public class JwtAuthenticationFilter implements Converter<Jwt, AbstractAuthenticationToken> {

    private final UserRepository userRepository;
    private final DeviceRepository deviceRepository;
    private final RefreshSessionRepository refreshSessionRepository;

    public JwtAuthenticationFilter(
            UserRepository userRepository,
            DeviceRepository deviceRepository,
            RefreshSessionRepository refreshSessionRepository) {
        this.userRepository = userRepository;
        this.deviceRepository = deviceRepository;
        this.refreshSessionRepository = refreshSessionRepository;
    }

    @Override
    public AbstractAuthenticationToken convert(Jwt jwt) {
        if (!"access".equals(jwt.getClaimAsString("typ"))) {
            throw new BadCredentialsException("Only access tokens are accepted");
        }
        try {
            UUID userId = UUID.fromString(jwt.getSubject());
            UUID sessionId = UUID.fromString(requiredClaim(jwt, "sid"));
            UUID serverDeviceId = UUID.fromString(requiredClaim(jwt, "serverDeviceId"));
            Object generation = jwt.getClaims().get("credentialGeneration");
            if (!(generation instanceof Number value)
                    || userRepository.findById(userId)
                    .filter(user -> user.getStatus() == UserStatus.ACTIVE && user.getCredentialGeneration() == value.longValue())
                    .isEmpty()
                    || deviceRepository.findByIdAndUserId(serverDeviceId, userId)
                    .filter(device -> device.getRevokedAt() == null)
                    .isEmpty()
                    || refreshSessionRepository.findByIdAndUserId(sessionId, userId)
                    .filter(session -> session.getRevokedAt() == null && serverDeviceId.equals(session.getServerDeviceId()))
                    .isEmpty()) {
                throw new BadCredentialsException("Account is unavailable");
            }
            AuthenticatedUser principal = new AuthenticatedUser(userId, sessionId, serverDeviceId);
            return new UsernamePasswordAuthenticationToken(
                    principal,
                    jwt,
                    AuthorityUtils.NO_AUTHORITIES);
        } catch (IllegalArgumentException exception) {
            throw new BadCredentialsException("Invalid access token claims", exception);
        }
    }

    private String requiredClaim(Jwt jwt, String name) {
        String value = jwt.getClaimAsString(name);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Missing " + name);
        }
        return value;
    }
}
