package com.auralis.app;

import com.auralis.app.ai.AiProviderType;
import com.auralis.app.ai.AiSettingsCommand;
import com.auralis.app.ai.AiSettingsService;
import com.auralis.app.ai.AiSettingsView;
import com.auralis.app.ai.internal.persistence.AiCredentialEntity;
import com.auralis.app.ai.internal.persistence.AiCredentialRepository;
import com.auralis.app.ai.internal.security.AiKeyCipher;
import com.auralis.app.ai.internal.security.ProviderEndpointPolicy;
import com.auralis.app.ai.usage.AiCredentialSource;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.shared.config.AuralisProperties;
import com.auralis.app.shared.error.DomainException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AiSettingsByokResolutionTests {

    @Mock
    private AiCredentialRepository credentialRepository;

    @Mock
    private ProviderEndpointPolicy endpointPolicy;

    @Mock
    private AuralisProperties properties;

    @Mock
    private IdentityService identityService;

    @Test
    void resolvesMostRecentlyUpdatedByokProviderWhenCompatibleRequested() {
        UUID userId = UUID.randomUUID();
        AiKeyCipher keyCipher = new AiKeyCipher("0123456789abcdef0123456789abcdef");
        AiSettingsService service = new AiSettingsService(
                credentialRepository,
                keyCipher,
                endpointPolicy,
                properties,
                identityService,
                Clock.fixed(Instant.parse("2026-10-10T00:00:00Z"), ZoneOffset.UTC));
        AiCredentialEntity siliconFlow = new AiCredentialEntity(
                UUID.randomUUID(),
                userId,
                AiProviderType.SILICONFLOW,
                "https://api.siliconflow.cn/v1",
                "Qwen/Qwen2.5-7B-Instruct",
                keyCipher.encrypt("sf-secret-key"));
        AiCredentialEntity olderDeepSeek = new AiCredentialEntity(
                UUID.randomUUID(),
                userId,
                AiProviderType.DEEPSEEK,
                "https://api.deepseek.com/v1",
                "deepseek-chat",
                keyCipher.encrypt("ds-secret-key"));
        when(credentialRepository.findAllByUserIdOrderByUpdatedAtDesc(userId))
                .thenReturn(List.of(siliconFlow, olderDeepSeek));

        AiSettingsService.ResolvedSettings resolved = service.resolve(userId, AiProviderType.OPENAI_COMPATIBLE);

        assertThat(resolved.source()).isEqualTo(AiCredentialSource.USER_SUPPLIED);
        assertThat(resolved.provider()).isEqualTo(AiProviderType.SILICONFLOW);
        assertThat(resolved.chatModel()).isEqualTo("Qwen/Qwen2.5-7B-Instruct");
        assertThat(resolved.credential().baseUrl()).isEqualTo("https://api.siliconflow.cn/v1");
        assertThat(resolved.credential().apiKey()).isEqualTo("sf-secret-key");
    }

    @Test
    void upsertRejectsControlCharactersInApiKeyWithoutTouchingLockOrStorage() {
        UUID userId = UUID.randomUUID();
        AiKeyCipher keyCipher = new AiKeyCipher("0123456789abcdef0123456789abcdef");
        AiSettingsService service = new AiSettingsService(
                credentialRepository,
                keyCipher,
                endpointPolicy,
                properties,
                identityService,
                Clock.fixed(Instant.parse("2026-10-10T00:00:00Z"), ZoneOffset.UTC));
        when(endpointPolicy.validate(AiProviderType.DEEPSEEK, "https://api.deepseek.com"))
                .thenReturn(URI.create("https://api.deepseek.com"));

        for (String invalidKey : List.of("sk-secret\r\nX-Injected: true", "sk-secret\nbad", "sk-secret\0", "sk-secret\u007f")) {
            AiSettingsCommand command = new AiSettingsCommand(
                    AiProviderType.DEEPSEEK,
                    "https://api.deepseek.com",
                    "deepseek-chat",
                    invalidKey);
            assertThatThrownBy(() -> service.upsert(userId, command))
                    .isInstanceOf(DomainException.class)
                    .hasMessage("apiKey is invalid")
                    .hasMessageNotContaining("sk-secret")
                    .extracting(error -> ((DomainException) error).code())
                    .isEqualTo("VALIDATION_FAILED");
        }
        verifyNoInteractions(identityService, credentialRepository);
    }

    @Test
    void upsertTrimsSpacePaddedApiKeyBeforeEncrypting() {
        UUID userId = UUID.randomUUID();
        AiKeyCipher keyCipher = new AiKeyCipher("0123456789abcdef0123456789abcdef");
        AiSettingsService service = new AiSettingsService(
                credentialRepository,
                keyCipher,
                endpointPolicy,
                properties,
                identityService,
                Clock.fixed(Instant.parse("2026-10-10T00:00:00Z"), ZoneOffset.UTC));
        when(endpointPolicy.validate(AiProviderType.DEEPSEEK, "https://api.deepseek.com"))
                .thenReturn(URI.create("https://api.deepseek.com"));
        when(credentialRepository.findAllByUserIdOrderByUpdatedAtDesc(userId)).thenReturn(List.of());
        when(credentialRepository.findByUserIdAndProvider(userId, AiProviderType.DEEPSEEK))
                .thenReturn(Optional.empty());
        when(credentialRepository.saveAndFlush(any(AiCredentialEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        AiSettingsView view = service.upsert(userId, new AiSettingsCommand(
                AiProviderType.DEEPSEEK,
                "https://api.deepseek.com",
                "deepseek-chat",
                "  sk-valid-padded  "));

        ArgumentCaptor<AiCredentialEntity> captor = ArgumentCaptor.forClass(AiCredentialEntity.class);
        verify(credentialRepository).saveAndFlush(captor.capture());
        assertThat(view.hasApiKey()).isTrue();
        assertThat(keyCipher.decrypt(captor.getValue().getEncryptedApiKey())).isEqualTo("sk-valid-padded");
    }
}
