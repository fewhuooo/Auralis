package com.auralis.app;

import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.note.NoteKind;
import com.auralis.app.note.internal.persistence.NoteRepository;
import com.auralis.app.source.SourceCommand;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceType;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.support.AuthTestAccounts;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
@AutoConfigureMockMvc
class NoteDomainAndSyncTests {

    @Autowired private MockMvc mockMvc;
    @Autowired private IdentityService identityService;
    @Autowired private SubjectService subjectService;
    @Autowired private SourceService sourceService;
    @Autowired private NoteRepository noteRepository;

    private final ObjectMapper objectMapper = new ObjectMapper();

    @BeforeEach
    @AfterEach
    void cleanNotes() {
        noteRepository.deleteAll();
    }

    @Test
    void enforcesKindConstraintsCasUserIsolationAndPreservesEditsWhenLinkedSourceDeletes() throws Exception {
        AuthResult owner = registerUser("note-owner");
        AuthResult other = registerUser("note-other");
        String ownerAuth = "Bearer " + owner.tokens().accessToken();
        String otherAuth = "Bearer " + other.tokens().accessToken();

        var subjectA = subjectService.create(owner.user().id(), new SubjectCommand("Algorithms", null, null, "1"));
        var subjectB = subjectService.create(owner.user().id(), new SubjectCommand("Systems", null, null, "2"));
        var sourceA = sourceService.create(owner.user().id(), new SourceCommand(
                subjectA.id(), SourceType.TEXT, "Lecture 1", null, null, "Binary search notes", null));

        // 1. FILE_AI requires sourceId and allows at most one active note per source
        MvcResult fileAiCreated = mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Lecture 1 笔记","contentMarkdown":"# Summary"}
                                """.formatted(subjectA.id(), sourceA.id())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.noteKind").value(NoteKind.FILE_AI.name()))
                .andExpect(jsonPath("$.version").value(0))
                .andReturn();
        JsonNode fileAiJson = objectMapper.readTree(fileAiCreated.getResponse().getContentAsString());
        UUID fileAiId = UUID.fromString(fileAiJson.get("id").asText());

        mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Dup","contentMarkdown":"Dup"}
                                """.formatted(subjectA.id(), sourceA.id())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("MUTATION_REJECTED"));

        mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","noteKind":"FILE_AI","title":"Missing source","contentMarkdown":""}
                                """.formatted(subjectA.id())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // 2. SUBJECT_AI forbids sourceId and enforces one active note per subject
        mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","sourceId":"%s","noteKind":"SUBJECT_AI","title":"Bad","contentMarkdown":""}
                                """.formatted(subjectA.id(), sourceA.id())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","noteKind":"SUBJECT_AI","title":"整科梳理","contentMarkdown":"## Overview"}
                                """.formatted(subjectA.id())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.noteKind").value("SUBJECT_AI"));

        mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","noteKind":"SUBJECT_AI","title":"Dup Subject AI","contentMarkdown":""}
                                """.formatted(subjectA.id())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("MUTATION_REJECTED"));

        // 3. STANDALONE supports multiple notes per subject and empty initial markdown
        mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","noteKind":"STANDALONE","title":"自由笔记 A","contentMarkdown":""}
                                """.formatted(subjectA.id())))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","noteKind":"STANDALONE","title":"他科笔记","contentMarkdown":"Systems"}
                                """.formatted(subjectB.id())))
                .andExpect(status().isCreated());

        // Subject filter + cursor paging
        MvcResult firstPage = mockMvc.perform(get("/api/notes")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .param("subjectId", subjectB.id().toString())
                        .param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].title").value("他科笔记"))
                .andReturn();
        assertThat(objectMapper.readTree(firstPage.getResponse().getContentAsString()).get("hasMore").asBoolean()).isFalse();

        // 4. User isolation across accounts
        mockMvc.perform(get("/api/notes/{id}", fileAiId)
                        .header(HttpHeaders.AUTHORIZATION, otherAuth))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"));
        mockMvc.perform(put("/api/notes/{id}", fileAiId)
                        .header(HttpHeaders.AUTHORIZATION, otherAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Hijack","contentMarkdown":"x"}
                                """.formatted(subjectA.id(), sourceA.id())))
                .andExpect(status().isNotFound());

        // 5. Updating note after linked source is deleted succeeds and increments CAS version
        sourceService.delete(owner.user().id(), sourceA.id(), sourceA.version());
        mockMvc.perform(put("/api/notes/{id}", fileAiId)
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Lecture 1 定稿","contentMarkdown":"# Edited"}
                                """.formatted(subjectA.id(), sourceA.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.title").value("Lecture 1 定稿"));

        // Stale baseVersion fails with 409 conflict
        mockMvc.perform(put("/api/notes/{id}", fileAiId)
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"baseVersion":0,"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Stale","contentMarkdown":"x"}
                                """.formatted(subjectA.id(), sourceA.id())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("RESOURCE_VERSION_CONFLICT"));

        // Deleting subject cascades soft-deletion to subject notes
        subjectService.delete(owner.user().id(), subjectA.id(), subjectA.version());
        mockMvc.perform(get("/api/notes/{id}", fileAiId)
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth))
                .andExpect(status().isNotFound());
    }

    @Test
    void syncPushPullAndSnapshotHandleNoteLifecycle() throws Exception {
        AuthResult auth = registerUser("note-sync");
        String bearer = "Bearer " + auth.tokens().accessToken();
        var subject = subjectService.create(auth.user().id(), new SubjectCommand("Physics", null, null, "1"));
        UUID noteId = UUID.randomUUID();

        // Sync CREATE
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, bearer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[{
                                  "clientMutationId":"note-create-1",
                                  "resourceType":"NOTE",
                                  "resourceId":"%s",
                                  "mutationType":"CREATE",
                                  "baseVersion":0,
                                  "payload":{
                                    "subjectId":"%s",
                                    "noteKind":"STANDALONE",
                                    "title":"力学错题本",
                                    "contentMarkdown":"## 牛顿定律"
                                  }
                                }]}
                                """.formatted(auth.serverDeviceId(), noteId, subject.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].resourceType").value("NOTE"));

        // Snapshot includes created note
        mockMvc.perform(get("/api/sync/snapshot")
                        .header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.notes[?(@.id == '%s')].title", noteId.toString()).value("力学错题本"));

        // Sync UPDATE then DELETE
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, bearer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[{
                                  "clientMutationId":"note-update-1",
                                  "resourceType":"NOTE",
                                  "resourceId":"%s",
                                  "mutationType":"UPDATE",
                                  "baseVersion":0,
                                  "payload":{
                                    "subjectId":"%s",
                                    "noteKind":"STANDALONE",
                                    "title":"力学错题本 v2",
                                    "contentMarkdown":"## 更新正文"
                                  }
                                },{
                                  "clientMutationId":"note-delete-1",
                                  "resourceType":"NOTE",
                                  "resourceId":"%s",
                                  "mutationType":"DELETE",
                                  "baseVersion":1
                                }]}
                                """.formatted(auth.serverDeviceId(), noteId, subject.id(), noteId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[1].decision").value("APPLIED"));

        mockMvc.perform(get("/api/sync/pull")
                        .header(HttpHeaders.AUTHORIZATION, bearer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.changes[?(@.resourceType == 'NOTE')].mutationType")
                        .value(org.hamcrest.Matchers.contains("CREATE", "UPDATE", "DELETE")));
    }

    private AuthResult registerUser(String prefix) {
        return AuthTestAccounts.register(identityService, prefix + "-" + UUID.randomUUID(), "StrongPass!123",
                new DeviceCommand(prefix + "-device-" + UUID.randomUUID(), "Test Device", DevicePlatform.WEB));
    }
}
