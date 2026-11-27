package com.auralis.app;

import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.task.TaskCommand;
import com.auralis.app.task.TaskService;
import com.auralis.app.task.TaskStatus;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SyncControllerJsonCompatibilityTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private IdentityService identityService;

    @Autowired
    private SubjectService subjectService;

    @Autowired
    private TaskService taskService;

    @Test
    void acceptsAnObjectPayloadAtTheSyncHttpBoundary() throws Exception {
        AuthResult auth = AuthTestAccounts.register(identityService, "sync-json-" + UUID.randomUUID(),
                "sync-json-password",
                new DeviceCommand("sync-json-device-" + UUID.randomUUID(), "Sync JSON", DevicePlatform.WEB));
        UUID subjectId = UUID.randomUUID();

        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.tokens().accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[{
                                  "clientMutationId":"sync-json-1","resourceType":"SUBJECT",
                                  "resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                  "payload":{"name":"Sync JSON","sortKey":"001"}
                                }]}
                                """.formatted(auth.serverDeviceId(), subjectId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"));
    }

    @Test
    void duplicateCreateReturnsAnItemRejectionWithoutInterruptingTheHttpBatch() throws Exception {
        AuthResult auth = AuthTestAccounts.register(identityService, "sync-duplicate-" + UUID.randomUUID(), "sync-json-password", new DeviceCommand("sync-duplicate", "Sync JSON", DevicePlatform.WEB));
        UUID userId = auth.user().id();
        var existing = subjectService.create(userId, new SubjectCommand("Original", null, null, "001"));
        UUID followingId = UUID.randomUUID();

        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.tokens().accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[{
                                  "clientMutationId":"duplicate","resourceType":"SUBJECT",
                                  "resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                  "payload":{"name":"Replacement"}
                                },{
                                  "clientMutationId":"following","resourceType":"SUBJECT",
                                  "resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                  "payload":{"name":"Following"}
                                }]}
                                """.formatted(auth.serverDeviceId(), existing.id(), followingId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("REJECTED"))
                .andExpect(jsonPath("$.results[0].code").value("MUTATION_REJECTED"))
                .andExpect(jsonPath("$.results[0].current").doesNotExist())
                .andExpect(jsonPath("$.results[0].changeCursor").doesNotExist())
                .andExpect(jsonPath("$.results[1].decision").value("APPLIED"));

        org.assertj.core.api.Assertions.assertThat(subjectService.get(userId, existing.id()).name())
                .isEqualTo("Original");
        org.assertj.core.api.Assertions.assertThat(subjectService.get(userId, followingId).name())
                .isEqualTo("Following");
    }

    @Test
    void rollbackOnlyDomainFailuresBecomeReplayableItemReceiptsAndTheBatchContinues() throws Exception {
        AuthResult auth = AuthTestAccounts.register(identityService, "sync-rejections-" + UUID.randomUUID(), "sync-json-password", new DeviceCommand("sync-rejections", "Sync JSON", DevicePlatform.WEB));
        UUID userId = auth.user().id();
        var initial = subjectService.create(userId, new SubjectCommand("Original", null, null, "001"));
        var latest = subjectService.update(userId, initial.id(), initial.version(),
                new SubjectCommand("Edited elsewhere", null, null, "001"));
        UUID followingId = UUID.randomUUID();
        String authorization = "Bearer " + auth.tokens().accessToken();
        String body = """
                {"serverDeviceId":"%s","mutations":[{
                  "clientMutationId":"stale-delete","resourceType":"SUBJECT",
                  "resourceId":"%s","mutationType":"DELETE","baseVersion":%d
                },{
                  "clientMutationId":"missing-update","resourceType":"SUBJECT",
                  "resourceId":"%s","mutationType":"UPDATE","baseVersion":0,
                  "payload":{"name":"Missing"}
                },{
                  "clientMutationId":"following-create","resourceType":"SUBJECT",
                  "resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                  "payload":{"name":"Following"}
                }]}
                """.formatted(auth.serverDeviceId(), initial.id(), initial.version(), UUID.randomUUID(), followingId);

        var first = mockMvc.perform(post("/api/sync/push").header(HttpHeaders.AUTHORIZATION, authorization)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("CONFLICT"))
                .andExpect(jsonPath("$.results[0].code").value("RESOURCE_VERSION_CONFLICT"))
                .andExpect(jsonPath("$.results[0].current.version").value(latest.version()))
                .andExpect(jsonPath("$.results[0].changeCursor").doesNotExist())
                .andExpect(jsonPath("$.results[1].decision").value("REJECTED"))
                .andExpect(jsonPath("$.results[1].code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.results[1].changeCursor").doesNotExist())
                .andExpect(jsonPath("$.results[2].decision").value("APPLIED"))
                .andReturn().getResponse().getContentAsString();
        org.assertj.core.api.Assertions.assertThat(subjectService.get(userId, initial.id()).version())
                .isEqualTo(latest.version());
        org.assertj.core.api.Assertions.assertThat(subjectService.get(userId, followingId).name()).isEqualTo("Following");

        subjectService.update(userId, initial.id(), latest.version(), new SubjectCommand("Edited again", null, null, "001"));
        var replay = mockMvc.perform(post("/api/sync/push").header(HttpHeaders.AUTHORIZATION, authorization)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        org.assertj.core.api.Assertions.assertThat(objectMapper.readTree(replay).get("results"))
                .isEqualTo(objectMapper.readTree(first).get("results"));
    }

    @Test
    void appliesAndReplaysLegacyKnowledgeBlockPayloadWithRemovedFields() throws Exception {
        AuthResult auth = AuthTestAccounts.register(identityService, "sync-legacy-kb-" + UUID.randomUUID(),
                "sync-json-password",
                new DeviceCommand("sync-legacy-kb-device-" + UUID.randomUUID(), "Sync JSON", DevicePlatform.WEB));
        UUID subjectId = subjectService.create(auth.user().id(),
                new SubjectCommand("Sync legacy subject", null, null, "001")).id();
        UUID knowledgeBlockId = UUID.randomUUID();
        String body = """
                {"serverDeviceId":"%s","mutations":[{
                  "clientMutationId":"legacy-kb-create-1","resourceType":"KNOWLEDGE_BLOCK",
                  "resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                  "payload":{"subjectId":"%s","sourceId":null,"title":"Imported note",
                    "content":"User-authored body","colorOverride":null,
                    "summary":"Legacy generated summary","tags":["legacy-tag"]}
                }]}
                """.formatted(auth.serverDeviceId(), knowledgeBlockId, subjectId);

        var first = mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.tokens().accessToken())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].current.content").value("User-authored body"))
                .andReturn();

        String firstCursor = com.jayway.jsonpath.JsonPath.read(
                first.getResponse().getContentAsString(), "$.results[0].changeCursor");
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.tokens().accessToken())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].changeCursor").value(firstCursor))
                .andExpect(jsonPath("$.results[0].current.content").value("User-authored body"));
    }

    @Test
    void syncAcceptsTaskWithOptionalSubjectLocationAndFlexibleSchedule() throws Exception {
        AuthResult auth = AuthTestAccounts.register(identityService, "sync-task-flex-" + UUID.randomUUID(),
                "sync-json-password",
                new DeviceCommand("sync-task-flex-device-" + UUID.randomUUID(), "Sync flex", DevicePlatform.WEB));
        UUID subjectId = subjectService.create(auth.user().id(),
                new SubjectCommand("Sync flex subject", null, null, "001")).id();
        UUID taskId = UUID.randomUUID();
        String createPayload = """
                {"serverDeviceId":"%s","mutations":[{
                  "clientMutationId":"task-flex-create-1","resourceType":"TASK",
                  "resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                  "payload":{"subjectId":null,"title":"Campus Errand","status":"TODO",
                    "scheduledAt":"2026-09-25T08:00:00Z","dueAt":"2026-09-25T08:20:00Z",
                    "durationMinutes":45,"location":"Library 3F","sortKey":"001"}
                }]}
                """.formatted(auth.serverDeviceId(), taskId);

        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.tokens().accessToken())
                        .contentType(MediaType.APPLICATION_JSON).content(createPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].current.subjectId").doesNotExist())
                .andExpect(jsonPath("$.results[0].current.location").value("Library 3F"));

        String updatePayload = """
                {"serverDeviceId":"%s","mutations":[{
                  "clientMutationId":"task-flex-update-1","resourceType":"TASK",
                  "resourceId":"%s","mutationType":"UPDATE","baseVersion":0,
                  "payload":{"subjectId":"%s","title":"Campus Errand Updated","description":null,"status":"TODO",
                    "scheduledAt":"2026-09-25T23:30:00Z","dueAt":"2026-09-25T08:20:00Z",
                    "durationMinutes":45,"location":null,"sortKey":"001"}
                }]}
                """.formatted(auth.serverDeviceId(), taskId, subjectId);

        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + auth.tokens().accessToken())
                        .contentType(MediaType.APPLICATION_JSON).content(updatePayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].current.subjectId").value(subjectId.toString()))
                .andExpect(jsonPath("$.results[0].current.location").doesNotExist());

        var updated = taskService.get(auth.user().id(), taskId);
        org.assertj.core.api.Assertions.assertThat(updated.version()).isEqualTo(1L);
        org.assertj.core.api.Assertions.assertThat(updated.subjectId()).isEqualTo(subjectId);
        org.assertj.core.api.Assertions.assertThat(updated.location()).isNull();
    }
}
