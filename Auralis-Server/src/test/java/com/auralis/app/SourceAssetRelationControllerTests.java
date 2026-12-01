package com.auralis.app;

import com.auralis.app.support.AuthTestAccounts;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import com.auralis.app.ai.internal.persistence.IngestionJobEntity;
import com.auralis.app.ai.internal.persistence.IngestionJobRepository;
import com.auralis.app.identity.internal.persistence.DeviceRepository;
import com.auralis.app.identity.internal.persistence.RefreshSessionRepository;
import com.auralis.app.identity.internal.persistence.UserRepository;
import com.auralis.app.knowledge.internal.persistence.KnowledgeBlockRepository;
import com.auralis.app.relation.internal.persistence.RelationRepository;
import com.auralis.app.source.internal.persistence.AssetRepository;
import com.auralis.app.source.internal.persistence.SourceRepository;
import com.auralis.app.subject.internal.persistence.SubjectRepository;
import com.auralis.app.task.internal.persistence.TaskRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
@AutoConfigureMockMvc
class SourceAssetRelationControllerTests {

    @Autowired
    private MockMvc mockMvc;

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Autowired
    private RefreshSessionRepository refreshSessionRepository;

    @Autowired
    private DeviceRepository deviceRepository;

    @Autowired
    private RelationRepository relationRepository;

    @Autowired
    private KnowledgeBlockRepository knowledgeBlockRepository;

    @Autowired
    private SourceRepository sourceRepository;

    @Autowired
    private IngestionJobRepository ingestionJobRepository;

    @Autowired
    private AssetRepository assetRepository;

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private SubjectRepository subjectRepository;

    @Autowired
    private UserRepository userRepository;

    @BeforeEach
    void cleanData() {
        relationRepository.deleteAll();
        knowledgeBlockRepository.deleteAll();
        sourceRepository.deleteAll();
        assetRepository.deleteAll();
        taskRepository.deleteAll();
        subjectRepository.deleteAll();
        refreshSessionRepository.deleteAll();
        deviceRepository.deleteAll();
        userRepository.deleteAll();
    }

    @Test
    void newBusinessRoutesRequireAnAccessToken() throws Exception {
        java.util.UUID randomId = java.util.UUID.randomUUID();
        mockMvc.perform(get("/api/sources/{id}", randomId)).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/sources/{id}/reingest", randomId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"baseVersion\":0}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/assets/upload-intents")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"baseVersion\":0,\"clientImportId\":\"00000000-0000-0000-0000-000000000001\",\"originalName\":\"notes.md\","
                                + "\"sizeBytes\":20,\"mimeType\":\"text/markdown\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void uploadIntentRequiresClientImportId() throws Exception {
        JsonNode registered = register("required-key@example.com", "required-key-device");
        String token = bearer(registered.path("tokens").path("accessToken").asText());

        mockMvc.perform(post("/api/assets/upload-intents")
                        .header(HttpHeaders.AUTHORIZATION, token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"baseVersion\":0,\"originalName\":\"notes.md\","
                                + "\"sizeBytes\":20,\"mimeType\":\"text/markdown\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.fieldErrors[?(@.field == 'clientImportId')]").isNotEmpty());
    }

    @Test
    void sourceAssetAndRelationSyncLifecycleAndSourceGetWorkEndToEnd() throws Exception {
        JsonNode registered = register("owner@example.com", "owner-device");
        String token = bearer(registered.path("tokens").path("accessToken").asText());
        String serverDeviceId = registered.path("serverDeviceId").asText();
        java.util.UUID subjectId = java.util.UUID.randomUUID();
        java.util.UUID sourceId = java.util.UUID.randomUUID();
        java.util.UUID relationId = java.util.UUID.randomUUID();

        JsonNode intent = json(mockMvc.perform(post("/api/assets/upload-intents")
                        .header(HttpHeaders.AUTHORIZATION, token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"baseVersion\":0,\"clientImportId\":\"00000000-0000-0000-0000-000000000002\",\"originalName\":\"notes.md\","
                                + "\"sizeBytes\":20,\"mimeType\":\"text/markdown\"}"))
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.LOCATION,
                        org.hamcrest.Matchers.startsWith("/api/assets/")))
                .andReturn());
        String assetId = intent.path("assetId").asText();

        mockMvc.perform(post("/api/assets/{id}/complete", assetId)
                        .header(HttpHeaders.AUTHORIZATION, token))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UPLOAD_VALIDATION_FAILED"));

        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"mut-sub","resourceType":"SUBJECT","resourceId":"%s","mutationType":"CREATE","baseVersion":0,"payload":{"name":"Source Subject","sortKey":"001"}},
                                  {"clientMutationId":"mut-src","resourceType":"SOURCE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,"payload":{"subjectId":"%s","type":"TEXT","title":"Study note","rawText":"A source note"}},
                                  {"clientMutationId":"mut-rel","resourceType":"RELATION","resourceId":"%s","mutationType":"CREATE","baseVersion":0,"payload":{"sourceType":"SUBJECT","sourceId":"%s","targetType":"SOURCE","targetId":"%s","type":"REFERENCES"}}
                                ]}
                                """.formatted(serverDeviceId, subjectId, sourceId, subjectId, relationId, subjectId, sourceId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[1].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[2].decision").value("APPLIED"));

        JsonNode source = json(mockMvc.perform(get("/api/sources/{id}", sourceId)
                        .header(HttpHeaders.AUTHORIZATION, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ingestionStatus").value("PENDING"))
                .andExpect(jsonPath("$.ingestionRevision").isNotEmpty())
                .andReturn());

        mockMvc.perform(get("/api/sync/snapshot/pages")
                        .header(HttpHeaders.AUTHORIZATION, token)
                        .param("resourceType", "SOURCE"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.hasMore").value(false));
        mockMvc.perform(get("/api/sync/snapshot/pages")
                        .header(HttpHeaders.AUTHORIZATION, token)
                        .param("resourceType", "RELATION"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].type").value("REFERENCES"));

        String revision = source.path("ingestionRevision").asText();
        String sourceIdText = sourceId.toString();
        IngestionJobEntity staleJob = ingestionJobRepository.findAll().stream()
                .filter(job -> sourceIdText.equals(job.getSourceId().toString()))
                .findFirst()
                .orElseThrow();
        staleJob.markFailed(java.time.Instant.now(), "INGESTION_FAILED", "simulated terminal job while deleted");
        ingestionJobRepository.saveAndFlush(staleJob);

        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"mut-src-del","resourceType":"SOURCE","resourceId":"%s","mutationType":"DELETE","baseVersion":%d}
                                ]}
                                """.formatted(serverDeviceId, sourceId, source.path("version").asLong())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"));
        long deletedVersion = sourceRepository.findById(sourceId)
                .orElseThrow().getVersion();
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"mut-src-res","resourceType":"SOURCE","resourceId":"%s","mutationType":"RESTORE","baseVersion":%d}
                                ]}
                                """.formatted(serverDeviceId, sourceId, deletedVersion)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"));
        mockMvc.perform(get("/api/sources/{id}", sourceId)
                        .header(HttpHeaders.AUTHORIZATION, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ingestionStatus").value("PENDING"))
                .andExpect(jsonPath("$.ingestionRevision").value(revision));

        assertThat(ingestionJobRepository.findAll().stream()
                .filter(job -> sourceIdText.equals(job.getSourceId().toString()))
                .filter(IngestionJobEntity::isActive)
                .filter(job -> revision.equals(job.getIngestionRevision().toString())))
                .hasSize(1);
        assertThat(ingestionJobRepository.findAll().stream()
                .filter(job -> sourceIdText.equals(job.getSourceId().toString()))
                .filter(IngestionJobEntity::isActive)
                .filter(job -> revision.equals(job.getIngestionRevision().toString()))
                .findFirst().orElseThrow().getId())
                .isNotEqualTo(staleJob.getId());
        assertThat(sourceIdText).isNotBlank();
    }

    private JsonNode register(String username, String clientDeviceKey) throws Exception {
        String verification = AuthTestAccounts.registrationFields(mockMvc, AuthTestAccounts.newEmail());
        return json(mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{" + verification + "\"username\":\"" + username.split("@", 2)[0]
                                + "\",\"password\":\"Aa!bcdef\","
                                + "\"clientDeviceKey\":\"" + clientDeviceKey
                                + "\",\"deviceName\":\"Browser\",\"platform\":\"WEB\"}"))
                .andExpect(status().isCreated())
                .andReturn());
    }

    private JsonNode json(MvcResult result) throws Exception {
        return objectMapper.readTree(result.getResponse().getContentAsString());
    }

    private String bearer(String token) {
        return "Bearer " + token;
    }
}
