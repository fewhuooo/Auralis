package com.auralis.app;

import com.auralis.app.ai.AiProviderType;
import com.auralis.app.ai.AiSettingsCommand;
import com.auralis.app.ai.AiSettingsService;
import com.auralis.app.ai.AiSettingsView;
import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.support.AuthTestAccounts;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class AiSettingsPersistenceIntegrationTests {

    @Autowired
    private IdentityService identityService;

    @Autowired
    private AiSettingsService aiSettingsService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void unchangedResaveSwitchesActiveProviderBackAndReturnsFlushedUpdatedAt() {
        AuthResult auth = AuthTestAccounts.register(
                identityService,
                "ai-switch-" + UUID.randomUUID().toString().substring(0, 6),
                "Str0ng!Password",
                new DeviceCommand("pc-switch", "PC", DevicePlatform.WINDOWS));
        UUID userId = auth.user().id();

        AiSettingsView deepSeekInitial = aiSettingsService.upsert(userId, new AiSettingsCommand(
                AiProviderType.DEEPSEEK,
                "https://api.deepseek.com",
                "deepseek-chat",
                "sk-deepseek-key"));

        AiSettingsView siliconFlow = aiSettingsService.upsert(userId, new AiSettingsCommand(
                AiProviderType.SILICONFLOW,
                "https://api.siliconflow.cn/v1",
                "Qwen/Qwen2.5-7B-Instruct",
                "sk-siliconflow-key"));

        assertThat(aiSettingsService.resolve(userId, AiProviderType.OPENAI_COMPATIBLE).provider())
                .isEqualTo(AiProviderType.SILICONFLOW);

        AiSettingsView switchedBack = aiSettingsService.upsert(userId, new AiSettingsCommand(
                AiProviderType.DEEPSEEK,
                "https://api.deepseek.com",
                "deepseek-chat",
                null));

        Instant persistedUpdatedAt = jdbcTemplate.queryForObject(
                "select updated_at from ai_credentials where id = ?",
                OffsetDateTime.class,
                switchedBack.id())
                .toInstant()
                .truncatedTo(ChronoUnit.MICROS);

        assertThat(switchedBack.updatedAt().truncatedTo(ChronoUnit.MICROS))
                .isEqualTo(persistedUpdatedAt)
                .isAfter(deepSeekInitial.updatedAt().truncatedTo(ChronoUnit.MICROS))
                .isAfter(siliconFlow.updatedAt().truncatedTo(ChronoUnit.MICROS));

        List<AiSettingsView> list = aiSettingsService.list(userId);
        assertThat(list.getFirst().provider()).isEqualTo(AiProviderType.DEEPSEEK);
        assertThat(aiSettingsService.resolve(userId, AiProviderType.OPENAI_COMPATIBLE).provider())
                .isEqualTo(AiProviderType.DEEPSEEK);
    }

    @Test
    void persists200CharTrimmedChatModelAgainstV53Schema() {
        AuthResult auth = AuthTestAccounts.register(
                identityService,
                "ai-long-" + UUID.randomUUID().toString().substring(0, 6),
                "Str0ng!Password",
                new DeviceCommand("pc-long", "PC", DevicePlatform.WINDOWS));
        UUID userId = auth.user().id();
        String longModel = "provider/" + "m".repeat(191);
        assertThat(longModel).hasSize(200);

        AiSettingsView saved = aiSettingsService.upsert(userId, new AiSettingsCommand(
                AiProviderType.OPENAI_COMPATIBLE,
                "https://gateway.example/v1",
                "  " + longModel + "  ",
                "sk-compatible-key"));

        assertThat(saved.chatModel()).isEqualTo(longModel);
        assertThat(jdbcTemplate.queryForObject(
                "select chat_model from ai_credentials where id = ?",
                String.class,
                saved.id())).isEqualTo(longModel);
    }
}
