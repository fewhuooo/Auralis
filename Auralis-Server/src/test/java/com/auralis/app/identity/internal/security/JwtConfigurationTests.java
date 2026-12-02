package com.auralis.app.identity.internal.security;

import com.auralis.app.shared.config.AuralisProperties;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class JwtConfigurationTests {

    @Test
    void rejectsJwtSecretsShorterThanThirtyTwoUtf8Bytes() {
        JwtConfiguration configuration = new JwtConfiguration();
        AuralisProperties properties = new AuralisProperties(
                null,
                null,
                new AuralisProperties.Identity("short-secret-key", 900, 30),
                null);

        assertThatThrownBy(() -> configuration.jwtSecretKey(properties, new MockEnvironment()))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("32 UTF-8 bytes");
    }

    @Test
    void acceptsThirtyTwoByteJwtSecret() {
        JwtConfiguration configuration = new JwtConfiguration();
        String secret = "a-valid-secret-key-with-32-bytes";
        AuralisProperties properties = new AuralisProperties(
                null,
                null,
                new AuralisProperties.Identity(secret, 900, 30),
                null);

        assertThat(configuration.jwtSecretKey(properties, new MockEnvironment()).getEncoded())
                .isEqualTo(secret.getBytes(StandardCharsets.UTF_8));
    }
}
