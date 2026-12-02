package com.auralis.app.identity;

import com.auralis.app.AuralisApplication;
import com.auralis.app.identity.internal.persistence.RefreshSessionRepository;
import com.auralis.app.support.AuthTestAccounts;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class IdentityRetentionAndEmailRollbackTests {

    @Autowired
    private IdentityService identityService;

    @Autowired
    private IdentitySessionRetentionService retentionService;

    @Autowired
    private RefreshSessionRepository refreshSessionRepository;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @MockitoSpyBean
    private AuthEmailDelivery authEmailDelivery;

    @BeforeEach
    void cleanup() {
        Mockito.reset(authEmailDelivery);
        jdbcTemplate.update("delete from auth_email_codes where email_key <> 'global-send-rate'");
    }

    @Test
    void failedEmailSendRollsBackQuotaAndAllowsImmediateRetry() {
        String email = AuthTestAccounts.newEmail();
        doThrow(new IllegalStateException("smtp unavailable"))
                .doCallRealMethod()
                .when(authEmailDelivery).send(eq(email), any(), any());

        identityService.sendRegistrationCode(email);

        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> {
            Integer sends = jdbcTemplate.queryForObject(
                    "select sends from auth_email_codes where email_key <> 'global-send-rate'",
                    Integer.class);
            assertThat(sends).isZero();
        });

        identityService.sendRegistrationCode(email);
        String code = AuthTestAccounts.awaitCode(email);
        assertThat(code).matches("[0-9]{6}");
    }

    @Test
    void retentionPurgeDeletesExpiredRotationChainsWithFkLinksAndPreservesActiveFamilies() {
        AuthResult account = AuthTestAccounts.register(identityService,
                "retention-" + UUID.randomUUID().toString().substring(0, 8),
                "correct horse battery staple",
                new DeviceCommand("retention-dev", "Retention Device", DevicePlatform.WEB));

        UUID oldFamilyId = UUID.randomUUID();
        UUID oldSession1 = UUID.randomUUID();
        UUID oldSession2 = UUID.randomUUID();
        OffsetDateTime staleCreated = OffsetDateTime.ofInstant(Instant.now().minus(Duration.ofDays(20)), ZoneOffset.UTC);
        OffsetDateTime staleExpired = OffsetDateTime.ofInstant(Instant.now().minus(Duration.ofDays(10)), ZoneOffset.UTC);

        jdbcTemplate.update("""
                insert into refresh_sessions
                (id, user_id, device_id, rotation_family_id, token_hash, created_at, expires_at, last_used_at, rotated_at, revoked_at)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, oldSession2, account.user().id(), account.serverDeviceId(), oldFamilyId,
                "stale-hash-2-" + UUID.randomUUID(), staleCreated, staleExpired, staleCreated, null, staleExpired);
        jdbcTemplate.update("""
                insert into refresh_sessions
                (id, user_id, device_id, rotation_family_id, token_hash, created_at, expires_at, last_used_at, rotated_at, revoked_at, replaced_by_session_id)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, oldSession1, account.user().id(), account.serverDeviceId(), oldFamilyId,
                "stale-hash-1-" + UUID.randomUUID(), staleCreated, staleExpired, staleCreated, staleCreated, staleExpired, oldSession2);

        int deleted = retentionService.purgeExpiredSessionFamilies();
        assertThat(deleted).isGreaterThanOrEqualTo(2);
        assertThat(refreshSessionRepository.findById(account.sessionId())).isPresent();
        assertThat(refreshSessionRepository.findById(oldSession1)).isEmpty();
        assertThat(refreshSessionRepository.findById(oldSession2)).isEmpty();
    }
}
