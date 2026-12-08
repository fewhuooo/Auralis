package com.auralis.app;

import com.auralis.app.ai.AiCredential;
import com.auralis.app.ai.AiProviderDiscoveryService;
import com.auralis.app.ai.AiProviderType;
import com.auralis.app.ai.AiSettingsService;
import com.auralis.app.ai.AiProviderRequest;
import com.auralis.app.ai.AiProviderResponse;
import com.auralis.app.ai.internal.provider.AiProviderRegistry;
import com.auralis.app.ai.internal.provider.SiliconFlowAiProvider;
import com.auralis.app.ai.usage.AiInvocationGateway;
import com.auralis.app.ai.usage.AiInvocationResult;
import com.auralis.app.ai.usage.AiTaskScope;
import com.auralis.app.ai.usage.AiCredentialSource;
import com.auralis.app.ai.usage.AiOutputRole;
import com.auralis.app.ai.usage.AiStage;
import com.auralis.app.ai.internal.security.ProviderEndpointPolicy;
import com.auralis.app.ai.internal.security.ProviderHttpClient;
import com.auralis.app.ai.internal.security.ProviderHttpException;
import com.auralis.app.ai.internal.security.ProviderHttpTransport;
import com.auralis.app.ai.internal.security.ResolvedProviderEndpoint;
import com.auralis.app.shared.error.DomainException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.net.InetAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class AiProviderDiscoveryServiceTests {

    private static final String API_KEY = "saved-secret-key";
    private static final UUID USER_ID = UUID.randomUUID();
    private static final AiProviderType PROVIDER = AiProviderType.OPENAI_COMPATIBLE;
    private static final ResolvedProviderEndpoint ENDPOINT = new ResolvedProviderEndpoint(
            "provider.test", 443, List.of(InetAddress.getLoopbackAddress()), "/v1");

    @Test
    void listsModelsAndTestsSelectedChatModelWithoutRequiringModelsEndpointForTest() throws Exception {
        AiSettingsService settings = mock(AiSettingsService.class);
        ProviderEndpointPolicy endpointPolicy = mock(ProviderEndpointPolicy.class);
        when(settings.requireSavedByok(USER_ID, PROVIDER)).thenReturn(new AiSettingsService.ResolvedSettings(
                PROVIDER, "configured-model", new AiCredential("https://provider.test/v1", API_KEY), com.auralis.app.ai.usage.AiCredentialSource.USER_SUPPLIED));
        when(endpointPolicy.resolve(PROVIDER, URI.create("https://provider.test/v1"))).thenReturn(ENDPOINT);
        ProviderHttpTransport transport = new ProviderHttpTransport() {
            @Override
            public byte[] post(ResolvedProviderEndpoint endpoint, String path, String apiKey, byte[] requestBody) {
                assertThat(endpoint).isSameAs(ENDPOINT);
                assertThat(path).isEqualTo("/chat/completions");
                assertThat(apiKey).isEqualTo(API_KEY);
                String body = new String(requestBody, StandardCharsets.UTF_8);
                assertThat(body).contains("\"model\":\"configured-model\"")
                        .contains("\"max_tokens\":32")
                        .doesNotContain(API_KEY);
                return "{\"choices\":[{\"message\":{\"content\":\"\"}}]}"
                        .getBytes(StandardCharsets.UTF_8);
            }

            @Override
            public byte[] get(ResolvedProviderEndpoint endpoint, String path, String apiKey,
                    long connectTimeoutMillis, long responseTimeoutMillis) {
                assertThat(endpoint).isSameAs(ENDPOINT);
                assertThat(path).isEqualTo("/models");
                assertThat(apiKey).isEqualTo(API_KEY);
                return "{\"data\":[{\"id\":\"model-a\"},{\"id\":\"vendor/model-b\"},"
                        .concat("{\"id\":\"model-a\"},{\"id\":\" \"},{\"id\":12}]}")
                        .getBytes(StandardCharsets.UTF_8);
            }
        };

        AiProviderDiscoveryService service = new AiProviderDiscoveryService(settings, endpointPolicy,
                new ProviderHttpClient(new ObjectMapper(), transport, 4096), gateway(request -> {
                    assertThat(request.model()).isEqualTo("configured-model");
                    assertThat(request.maxTokens()).isEqualTo(32);
                    return new AiProviderResponse("OK", null, null, null);
                }));

        var models = service.listModels(USER_ID, PROVIDER);
        var tested = service.testConnection(USER_ID, PROVIDER);

        assertThat(models.provider()).isEqualTo(PROVIDER);
        assertThat(models.models()).containsExactly("model-a", "vendor/model-b");
        assertThat(tested.reachable()).isTrue();
        assertThat(tested.chatModel()).isEqualTo("configured-model");
        assertThat(models.toString()).doesNotContain(API_KEY);
        verify(settings, org.mockito.Mockito.never()).resolveServerManagedEmbedding();
        verify(settings, org.mockito.Mockito.times(2)).requireSavedByok(USER_ID, PROVIDER);
    }

    @Test
    void mapsAuthenticationAndCompatibilityFailuresWithoutEchoingCredential() {
        AiSettingsService settings = mock(AiSettingsService.class);
        ProviderEndpointPolicy endpointPolicy = mock(ProviderEndpointPolicy.class);
        when(settings.requireSavedByok(USER_ID, PROVIDER)).thenReturn(new AiSettingsService.ResolvedSettings(
                PROVIDER, "configured-model", new AiCredential("https://provider.test/v1", API_KEY), com.auralis.app.ai.usage.AiCredentialSource.USER_SUPPLIED));
        when(endpointPolicy.resolve(PROVIDER, URI.create("https://provider.test/v1"))).thenReturn(ENDPOINT);
        ProviderHttpTransport transport = new ProviderHttpTransport() {
            @Override
            public byte[] post(ResolvedProviderEndpoint endpoint, String path, String apiKey, byte[] body)
                    throws ProviderHttpException {
                throw new ProviderHttpException(401);
            }
        };
        AiProviderDiscoveryService service = new AiProviderDiscoveryService(settings, endpointPolicy,
                new ProviderHttpClient(new ObjectMapper(), transport, 4096), gateway(request -> {
                    throw new DomainException("MODEL_PROVIDER_ERROR",
                            "AI provider rejected the selected chat model or request");
                }));

        assertThatThrownBy(() -> service.testConnection(USER_ID, PROVIDER))
                .isInstanceOf(DomainException.class)
                .hasMessage("AI provider rejected the selected chat model or request")
                .hasMessageNotContaining(API_KEY)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("MODEL_PROVIDER_ERROR");
    }

    private AiInvocationGateway gateway(java.util.function.Function<AiProviderRequest, AiProviderResponse> complete) {
        return context -> new AiTaskScope() {
            private final UUID taskId = UUID.randomUUID();
            @Override public UUID taskId() { return taskId; }
            @Override public <T> AiInvocationResult<T> metadata(
                    AiStage stage, AiProviderType provider, String model, AiCredentialSource source,
                    Supplier<T> operation) {
                assertThat(stage).isEqualTo(AiStage.PROVIDER_METADATA);
                assertThat(source).isEqualTo(AiCredentialSource.USER_SUPPLIED);
                return new AiInvocationResult<>(operation.get(), null);
            }
            @Override public AiInvocationResult<AiProviderResponse> complete(
                    AiStage stage, AiProviderType provider, AiProviderRequest request,
                    AiCredential credential, AiCredentialSource source, long timeout, AiOutputRole role) {
                assertThat(stage).isEqualTo(AiStage.PROVIDER_TEST);
                assertThat(source).isEqualTo(AiCredentialSource.USER_SUPPLIED);
                assertThat(role).isEqualTo(AiOutputRole.GENERAL);
                return new AiInvocationResult<>(complete.apply(request), null);
            }
            @Override public com.auralis.app.ai.usage.AiProviderUsage usage() { return null; }
            @Override public com.auralis.app.ai.usage.AiProviderUsage usage(
                    com.auralis.app.ai.usage.AiCredentialSource source) { return null; }
            @Override public void close() { }
        };
    }

    @Test
    void siliconFlowProviderRegistersAndFallsBackWhenTimeoutIsNonPositive() {
        ProviderEndpointPolicy endpointPolicy = mock(ProviderEndpointPolicy.class);
        when(endpointPolicy.resolve(AiProviderType.SILICONFLOW, URI.create("https://api.siliconflow.cn/v1")))
                .thenReturn(ENDPOINT);
        ProviderHttpTransport transport = new ProviderHttpTransport() {
            @Override
            public byte[] post(ResolvedProviderEndpoint endpoint, String path, String apiKey, byte[] requestBody) {
                assertThat(endpoint).isSameAs(ENDPOINT);
                assertThat(path).isEqualTo("/chat/completions");
                assertThat(apiKey).isEqualTo(API_KEY);
                return "{\"choices\":[{\"message\":{\"content\":\"OK\"}}]}"
                        .getBytes(StandardCharsets.UTF_8);
            }
        };
        SiliconFlowAiProvider siliconFlowProvider = new SiliconFlowAiProvider(
                endpointPolicy, new ProviderHttpClient(new ObjectMapper(), transport, 4096));
        AiProviderRegistry registry = new AiProviderRegistry(List.of(siliconFlowProvider));

        AiProviderResponse response = registry.require(AiProviderType.SILICONFLOW).complete(
                new AiProviderRequest(
                        "Qwen/Qwen2.5-7B-Instruct",
                        List.of(new AiProviderRequest.Message(com.auralis.app.ai.AiMessageRole.USER, "ping")),
                        0.0,
                        32),
                new AiCredential("https://api.siliconflow.cn/v1", API_KEY),
                0L);

        assertThat(response.content()).isEqualTo("OK");
    }

    @Test
    void listModelsMapsControlCharacterApiKeyToValidationFailedWithoutCauseOrSecretLeak() {
        AiSettingsService settings = mock(AiSettingsService.class);
        ProviderEndpointPolicy endpointPolicy = mock(ProviderEndpointPolicy.class);
        when(settings.requireSavedByok(USER_ID, PROVIDER)).thenReturn(new AiSettingsService.ResolvedSettings(
                PROVIDER,
                "configured-model",
                new AiCredential("https://provider.test/v1", "saved-secret\r\nX-Injected: bad"),
                com.auralis.app.ai.usage.AiCredentialSource.USER_SUPPLIED));
        ProviderHttpTransport transport = mock(ProviderHttpTransport.class);
        AiInvocationGateway invocationGateway = mock(AiInvocationGateway.class);
        AiProviderDiscoveryService service = new AiProviderDiscoveryService(
                settings,
                endpointPolicy,
                new ProviderHttpClient(new ObjectMapper(), transport, 4096),
                invocationGateway);

        assertThatThrownBy(() -> service.listModels(USER_ID, PROVIDER))
                .isInstanceOf(DomainException.class)
                .hasMessage("Saved AI provider API key is invalid")
                .hasMessageNotContaining("saved-secret")
                .hasMessageNotContaining("X-Injected")
                .satisfies(error -> {
                    assertThat(((DomainException) error).code()).isEqualTo("VALIDATION_FAILED");
                    assertThat(error.getCause()).isNull();
                });

        verify(settings).requireSavedByok(USER_ID, PROVIDER);
        verifyNoInteractions(invocationGateway, endpointPolicy, transport);
    }

    @Test
    void testConnectionMapsControlCharacterApiKeyToValidationFailedWithoutCauseOrSecretLeak() {
        AiSettingsService settings = mock(AiSettingsService.class);
        ProviderEndpointPolicy endpointPolicy = mock(ProviderEndpointPolicy.class);
        when(settings.requireSavedByok(USER_ID, PROVIDER)).thenReturn(new AiSettingsService.ResolvedSettings(
                PROVIDER,
                "configured-model",
                new AiCredential("https://provider.test/v1", "saved-secret\r\nX-Injected: bad"),
                com.auralis.app.ai.usage.AiCredentialSource.USER_SUPPLIED));
        ProviderHttpTransport transport = mock(ProviderHttpTransport.class);
        AiInvocationGateway invocationGateway = mock(AiInvocationGateway.class);
        AiProviderDiscoveryService service = new AiProviderDiscoveryService(
                settings,
                endpointPolicy,
                new ProviderHttpClient(new ObjectMapper(), transport, 4096),
                invocationGateway);

        assertThatThrownBy(() -> service.testConnection(USER_ID, PROVIDER))
                .isInstanceOf(DomainException.class)
                .hasMessage("Saved AI provider API key is invalid")
                .hasMessageNotContaining("saved-secret")
                .hasMessageNotContaining("X-Injected")
                .satisfies(error -> {
                    assertThat(((DomainException) error).code()).isEqualTo("VALIDATION_FAILED");
                    assertThat(error.getCause()).isNull();
                });

        verify(settings).requireSavedByok(USER_ID, PROVIDER);
        verifyNoInteractions(invocationGateway, endpointPolicy, transport);
    }

    @Test
    void providerCompleteRejectsControlCharacterApiKeyWithValidationFailedWithoutCallingTransport() {
        ProviderEndpointPolicy endpointPolicy = mock(ProviderEndpointPolicy.class);
        ProviderHttpTransport transport = mock(ProviderHttpTransport.class);
        SiliconFlowAiProvider siliconFlowProvider = new SiliconFlowAiProvider(
                endpointPolicy, new ProviderHttpClient(new ObjectMapper(), transport, 4096));

        AiProviderRequest request = new AiProviderRequest(
                "Qwen/Qwen2.5-7B-Instruct",
                List.of(new AiProviderRequest.Message(com.auralis.app.ai.AiMessageRole.USER, "ping")),
                0.0,
                32);

        assertThatThrownBy(() -> siliconFlowProvider.complete(
                request,
                new AiCredential("https://api.siliconflow.cn/v1", "saved-secret\r\nX-Injected: bad"),
                0L))
                .isInstanceOf(DomainException.class)
                .hasMessage("AI provider API key is invalid")
                .hasMessageNotContaining("saved-secret")
                .hasMessageNotContaining("X-Injected")
                .satisfies(error -> {
                    assertThat(((DomainException) error).code()).isEqualTo("VALIDATION_FAILED");
                    assertThat(error.getCause()).isNull();
                });

        verifyNoInteractions(endpointPolicy, transport);
    }
}
