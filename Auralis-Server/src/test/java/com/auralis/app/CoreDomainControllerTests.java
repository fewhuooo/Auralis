package com.auralis.app;

import com.auralis.app.identity.internal.persistence.DeviceRepository;
import com.auralis.app.identity.internal.persistence.RefreshSessionRepository;
import com.auralis.app.identity.internal.persistence.UserRepository;
import com.auralis.app.knowledge.KnowledgeBlockCommand;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.knowledge.KnowledgeBlockView;
import com.auralis.app.knowledge.internal.persistence.KnowledgeBlockRepository;
import com.auralis.app.relation.internal.persistence.RelationRepository;
import com.auralis.app.source.SourceCommand;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceType;
import com.auralis.app.source.SourceView;
import com.auralis.app.source.internal.persistence.AssetRepository;
import com.auralis.app.source.internal.persistence.SourceRepository;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.subject.internal.persistence.SubjectRepository;
import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.task.internal.persistence.TaskRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.UUID;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
@AutoConfigureMockMvc
class CoreDomainControllerTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    @Autowired
    private SubjectService subjectService;

    @Autowired
    private SourceService sourceService;

    @Autowired
    private KnowledgeBlockService knowledgeBlockService;

    @Autowired
    private RefreshSessionRepository refreshSessionRepository;

    @Autowired
    private DeviceRepository deviceRepository;

    @Autowired
    private KnowledgeBlockRepository knowledgeBlockRepository;

    @Autowired
    private RelationRepository relationRepository;

    @Autowired
    private SourceRepository sourceRepository;

    @Autowired
    private AssetRepository assetRepository;

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private SubjectRepository subjectRepository;

    @Autowired
    private UserRepository userRepository;

    private final ObjectMapper objectMapper = new ObjectMapper();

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
    void removedLegacyCoreCrudRoutesAreNotMapped() {
        var routePatterns = handlerMapping.getHandlerMethods().keySet().stream()
                .flatMap(mapping -> mapping.getPatternValues().stream())
                .collect(Collectors.toSet());

        assertThat(routePatterns).doesNotContain(
                "/api/subjects",
                "/api/subjects/{id}",
                "/api/subjects/{id}/restore",
                "/api/tasks",
                "/api/tasks/{id}",
                "/api/tasks/{id}/restore",
                "/api/notes",
                "/api/notes/{id}",
                "/api/notes/{id}/restore",
                "/api/relations",
                "/api/relations/{id}",
                "/api/relations/{id}/restore",
                "/api/sources",
                "/api/sources/{id}/restore",
                "/api/knowledge-blocks",
                "/api/knowledge-blocks/{id}/restore",
                "/api/stats/overview",
                "/api/stats/weekly",
                "/api/stats/subjects/{subjectId}");
        assertThat(routePatterns).contains(
                "/api/sources/{id}",
                "/api/sources/{id}/reingest",
                "/api/knowledge-blocks/{id}");
    }

    @Test
    void remainingSourceAndKnowledgeBlockRoutesRequireAuthAndEnforceOwnerAndVersion() throws Exception {
        UUID randomId = UUID.randomUUID();
        mockMvc.perform(get("/api/sources/{id}", randomId)).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/sources/{id}/reingest", randomId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"baseVersion\":0}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/knowledge-blocks/{id}", randomId)).andExpect(status().isUnauthorized());

        JsonNode alice = register("alice@example.com", "alice-device");
        JsonNode bob = register("bob@example.com", "bob-device");
        UUID aliceUserId = UUID.fromString(alice.path("user").path("id").asText());
        String aliceToken = bearer(alice.path("tokens").path("accessToken").asText());
        String bobToken = bearer(bob.path("tokens").path("accessToken").asText());

        UUID subjectId = subjectService.create(aliceUserId, new SubjectCommand("Physics", null, null, "001")).id();
        SourceView source = sourceService.create(aliceUserId, new SourceCommand(
                subjectId, SourceType.TEXT, "Lecture 1", null, null, "Force equals mass times acceleration.", null));
        KnowledgeBlockView block = knowledgeBlockService.create(aliceUserId, new KnowledgeBlockCommand(
                subjectId, source.id(), "Newton's Second Law", "F = m * a", null));

        mockMvc.perform(get("/api/sources/{id}", source.id())
                        .header(HttpHeaders.AUTHORIZATION, aliceToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(source.id().toString()))
                .andExpect(jsonPath("$.version").value(0));

        mockMvc.perform(get("/api/sources/{id}", source.id())
                        .header(HttpHeaders.AUTHORIZATION, bobToken))
                .andExpect(status().isNotFound());

        mockMvc.perform(get("/api/knowledge-blocks/{id}", block.id())
                        .header(HttpHeaders.AUTHORIZATION, aliceToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(block.id().toString()))
                .andExpect(jsonPath("$.content").value("F = m * a"))
                .andExpect(jsonPath("$.version").value(0));

        mockMvc.perform(get("/api/knowledge-blocks/{id}", block.id())
                        .header(HttpHeaders.AUTHORIZATION, bobToken))
                .andExpect(status().isNotFound());

        SourceView indexed = sourceService.markIndexing(aliceUserId, source.id());
        mockMvc.perform(post("/api/sources/{id}/reingest", source.id())
                        .header(HttpHeaders.AUTHORIZATION, aliceToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"baseVersion\":99}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("RESOURCE_VERSION_CONFLICT"));

        mockMvc.perform(post("/api/sources/{id}/reingest", source.id())
                        .header(HttpHeaders.AUTHORIZATION, aliceToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"baseVersion\":" + indexed.version() + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ingestionStatus").value("PENDING"))
                .andExpect(jsonPath("$.version").value(indexed.version() + 1));
    }

    private JsonNode register(String username, String clientDeviceKey) throws Exception {
        String verification = AuthTestAccounts.registrationFields(mockMvc, AuthTestAccounts.newEmail());
        return json(mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{" + verification + "\"username\":\"" + username.split("@", 2)[0]
                                + "\",\"password\":\"Aa!bcdef\",\"clientDeviceKey\":\""
                                + clientDeviceKey + "\",\"deviceName\":\"Browser\",\"platform\":\"WEB\"}"))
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
