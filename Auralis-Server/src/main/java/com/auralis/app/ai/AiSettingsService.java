package com.auralis.app.ai;

import com.auralis.app.ai.internal.persistence.AiCredentialEntity;
import com.auralis.app.ai.internal.persistence.AiCredentialRepository;
import com.auralis.app.ai.internal.security.AiKeyCipher;
import com.auralis.app.ai.internal.security.ProviderEndpointPolicy;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.shared.config.AuralisProperties;
import com.auralis.app.ai.usage.AiCredentialSource;
import com.auralis.app.shared.error.DomainException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

@Service
public class AiSettingsService {

    private static final Logger LOGGER = LoggerFactory.getLogger(AiSettingsService.class);
    private static final int MAX_CHAT_MODEL_LENGTH = 240;

    private final AiCredentialRepository credentialRepository;
    private final AiKeyCipher keyCipher;
    private final ProviderEndpointPolicy endpointPolicy;
    private final AuralisProperties properties;
    private final IdentityService identityService;
    private final Clock clock;

    public AiSettingsService(
            AiCredentialRepository credentialRepository,
            AiKeyCipher keyCipher,
            ProviderEndpointPolicy endpointPolicy,
            AuralisProperties properties,
            IdentityService identityService,
            Clock clock) {
        this.credentialRepository = credentialRepository;
        this.keyCipher = keyCipher;
        this.endpointPolicy = endpointPolicy;
        this.properties = properties;
        this.identityService = identityService;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<AiSettingsView> list(UUID userId) {
        return credentialRepository.findAllByUserIdOrderByUpdatedAtDesc(userId).stream()
                .map(this::toView)
                .toList();
    }

    @Transactional
    public AiSettingsView upsert(UUID userId, AiSettingsCommand command) {
        java.net.URI validatedBaseUrl = validate(command);
        if (containsControlCharacter(command.apiKey())) {
            throw new DomainException("VALIDATION_FAILED", "apiKey is invalid");
        }
        String baseUrl = validatedBaseUrl.toString();
        String chatModel = command.chatModel().trim();
        identityService.lockUserForScheduling(userId);
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        List<AiCredentialEntity> userCredentials = credentialRepository.findAllByUserIdOrderByUpdatedAtDesc(userId);
        Instant latestUpdatedAt = userCredentials.isEmpty() ? null : userCredentials.getFirst().getUpdatedAt();
        Instant targetUpdatedAt = latestUpdatedAt != null && !now.isAfter(latestUpdatedAt)
                ? latestUpdatedAt.plusNanos(1_000)
                : now;
        AiCredentialEntity existing = credentialRepository
                .findByUserIdAndProvider(userId, command.provider())
                .orElse(null);
        String encryptedApiKey = existing == null ? null : existing.getEncryptedApiKey();
        if (command.apiKey() != null && !command.apiKey().isBlank()) {
            encryptedApiKey = keyCipher.encrypt(command.apiKey().trim());
        }
        if (encryptedApiKey == null || encryptedApiKey.isBlank()) {
            throw new DomainException("VALIDATION_FAILED", "apiKey is required when configuring a provider");
        }
        AiCredentialEntity entity = existing != null
                ? existing
                : new AiCredentialEntity(
                        UUID.randomUUID(), userId, command.provider(),
                        baseUrl, chatModel, encryptedApiKey, targetUpdatedAt);
        if (existing != null) {
            existing.updateChatSettings(baseUrl, chatModel, encryptedApiKey, targetUpdatedAt);
        }
        return toView(credentialRepository.saveAndFlush(entity));
    }

    @Transactional(readOnly = true)
    public ResolvedSettings resolve(UUID userId, AiProviderType provider) {
        AiCredentialEntity entity = null;
        if (provider == AiProviderType.OPENAI_COMPATIBLE) {
            entity = credentialRepository.findAllByUserIdOrderByUpdatedAtDesc(userId).stream()
                    .filter(candidate -> candidate.getEncryptedApiKey() != null
                            && !candidate.getEncryptedApiKey().isBlank())
                    .findFirst()
                    .orElse(null);
        }
        if (entity == null) {
            entity = credentialRepository.findByUserIdAndProvider(userId, provider).orElse(null);
        }
        if (entity != null && entity.getEncryptedApiKey() != null && !entity.getEncryptedApiKey().isBlank()) {
            LOGGER.info("AI_SETTINGS_RESOLVED userId={} provider={} source=BYOK endpointHost={} chatModel={}",
                    userId, entity.getProvider(), safeHost(entity.getBaseUrl()), entity.getChatModel());
            return new ResolvedSettings(
                    entity.getProvider(),
                    entity.getChatModel(),
                    new AiCredential(entity.getBaseUrl(), keyCipher.decrypt(entity.getEncryptedApiKey())),
                    AiCredentialSource.USER_SUPPLIED);
        }

        AuralisProperties.GenerationEndpoint generation = requirePlatformGeneration(provider);

        LOGGER.info("AI_SETTINGS_RESOLVED userId={} provider={} source=ENV_DEFAULT endpointHost={} chatModel={}",
                userId, provider, safeHost(generation.baseUrl()), generation.model());
        return new ResolvedSettings(
                provider,
                generation.model(),
                new AiCredential(generation.baseUrl(), generation.apiKey()), AiCredentialSource.PLATFORM);
    }

    @Transactional(readOnly = true)
    public ResolvedSettings requireSavedByok(UUID userId, AiProviderType provider) {
        AiCredentialEntity entity = credentialRepository.findByUserIdAndProvider(userId, provider)
                .filter(saved -> saved.getEncryptedApiKey() != null && !saved.getEncryptedApiKey().isBlank())
                .orElseThrow(() -> new DomainException("MODEL_UNAVAILABLE", "Saved AI provider settings are required"));
        LOGGER.info("AI_SETTINGS_RESOLVED userId={} provider={} source=BYOK endpointHost={} chatModel={}",
                userId, provider, safeHost(entity.getBaseUrl()), entity.getChatModel());
        return new ResolvedSettings(entity.getProvider(), entity.getChatModel(),
                new AiCredential(entity.getBaseUrl(), keyCipher.decrypt(entity.getEncryptedApiKey())),
                AiCredentialSource.USER_SUPPLIED);
    }

    @Transactional(readOnly = true)
    public ResolvedSettings resolveServerManagedEmbedding() {
        AuralisProperties.ModelEndpoint embedding = properties.ai().embedding();
        if (embedding == null || !configured(embedding.baseUrl(), embedding.model(), embedding.apiKey())) {
            throw new DomainException("MODEL_UNAVAILABLE", "Server-managed embedding provider is not configured");
        }
        LOGGER.info("AI_EMBEDDING_SETTINGS_RESOLVED provider={} source=SERVER_DEFAULT endpointHost={} model={}",
                AiProviderType.OPENAI_COMPATIBLE, safeHost(embedding.baseUrl()), embedding.model());
        return new ResolvedSettings(AiProviderType.OPENAI_COMPATIBLE, null,
                new AiCredential(embedding.baseUrl(), embedding.apiKey(), embedding.model()),
                AiCredentialSource.PLATFORM);
    }

    private AuralisProperties.GenerationEndpoint requirePlatformGeneration(AiProviderType provider) {
        AuralisProperties.GenerationEndpoint generation = provider == AiProviderType.OPENAI_COMPATIBLE
                ? properties.ai().generation() : null;
        if (generation == null || !configured(generation.baseUrl(), generation.model(), generation.apiKey())) {
            throw new DomainException("MODEL_UNAVAILABLE", "AI provider is not configured");
        }
        return generation;
    }

    private boolean configured(String baseUrl, String model, String apiKey) {
        return !blank(baseUrl) && !blank(model) && !blank(apiKey);
    }

    private java.net.URI validate(AiSettingsCommand command) {
        if (command.baseUrl() == null || command.baseUrl().isBlank()) {
            throw new DomainException("VALIDATION_FAILED", "baseUrl is required");
        }
        String trimmedModel = command.chatModel() == null ? "" : command.chatModel().trim();
        if (trimmedModel.isBlank()) {
            throw new DomainException("VALIDATION_FAILED", "chatModel is required");
        }
        if (trimmedModel.indexOf('\0') >= 0 || trimmedModel.length() > MAX_CHAT_MODEL_LENGTH) {
            throw new DomainException("VALIDATION_FAILED", "chatModel is invalid");
        }
        return endpointPolicy.validate(command.provider(), command.baseUrl());
    }

    private AiSettingsView toView(AiCredentialEntity entity) {
        return new AiSettingsView(
                entity.getId(),
                entity.getProvider(),
                entity.getBaseUrl(),
                entity.getChatModel(),
                entity.getEncryptedApiKey() != null && !entity.getEncryptedApiKey().isBlank(),
                entity.getUpdatedAt());
    }

    private boolean blank(String value) {
        return value == null || value.isBlank();
    }

    private static boolean containsControlCharacter(String value) {
        if (value == null) {
            return false;
        }
        for (int index = 0; index < value.length(); index++) {
            char ch = value.charAt(index);
            if (ch <= 0x1F || ch == 0x7F) {
                return true;
            }
        }
        return false;
    }

    private String safeHost(String baseUrl) {
        try {
            String host = java.net.URI.create(baseUrl == null ? "" : baseUrl.trim()).getHost();
            return host == null || host.isBlank() ? "<unknown>" : host;
        } catch (IllegalArgumentException exception) {
            return "<invalid>";
        }
    }

    public record ResolvedSettings(AiProviderType provider, String chatModel, AiCredential credential,
                                   AiCredentialSource source) {
        public ResolvedSettings {
            java.util.Objects.requireNonNull(source, "source");
        }
    }

}
