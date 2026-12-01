package com.auralis.app;

import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.note.NoteKind;
import com.auralis.app.note.NoteService;
import com.auralis.app.note.internal.persistence.NoteRepository;
import com.auralis.app.shared.error.DomainException;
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
import tools.jackson.databind.ObjectMapper;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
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
    @Autowired private NoteService noteService;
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

        UUID fileAiId = UUID.randomUUID();
        UUID subjectAiId = UUID.randomUUID();
        UUID standaloneAId = UUID.randomUUID();
        UUID standaloneBId = UUID.randomUUID();

        // 1. FILE_AI requires sourceId and allows at most one active note per source
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[{
                                  "clientMutationId":"c-file-1","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                  "payload":{"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Lecture 1 笔记","contentMarkdown":"# Summary"}
                                }]}
                                """.formatted(owner.serverDeviceId(), fileAiId, subjectA.id(), sourceA.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].current.version").value(0));

        assertThat(noteService.get(owner.user().id(), fileAiId).noteKind()).isEqualTo(NoteKind.FILE_AI);

        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"c-file-dup","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Dup","contentMarkdown":"Dup"}},
                                  {"clientMutationId":"c-file-nosrc","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","noteKind":"FILE_AI","title":"Missing source","contentMarkdown":""}}
                                ]}
                                """.formatted(owner.serverDeviceId(), UUID.randomUUID(), subjectA.id(), sourceA.id(), UUID.randomUUID(), subjectA.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("REJECTED"))
                .andExpect(jsonPath("$.results[0].code").value("MUTATION_REJECTED"))
                .andExpect(jsonPath("$.results[1].decision").value("REJECTED"))
                .andExpect(jsonPath("$.results[1].code").value("VALIDATION_FAILED"));

        // 2. SUBJECT_AI forbids sourceId and enforces one active note per subject
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"c-subj-bad","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","sourceId":"%s","noteKind":"SUBJECT_AI","title":"Bad","contentMarkdown":""}},
                                  {"clientMutationId":"c-subj-ok","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","noteKind":"SUBJECT_AI","title":"整科梳理","contentMarkdown":"## Overview"}},
                                  {"clientMutationId":"c-subj-dup","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","noteKind":"SUBJECT_AI","title":"Dup Subject AI","contentMarkdown":""}}
                                ]}
                                """.formatted(owner.serverDeviceId(), UUID.randomUUID(), subjectA.id(), sourceA.id(),
                                subjectAiId, subjectA.id(), UUID.randomUUID(), subjectA.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("REJECTED"))
                .andExpect(jsonPath("$.results[0].code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.results[1].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[2].decision").value("REJECTED"))
                .andExpect(jsonPath("$.results[2].code").value("MUTATION_REJECTED"));

        // 3. STANDALONE supports multiple notes per subject and empty initial markdown
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"c-stand-a","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","noteKind":"STANDALONE","title":"自由笔记 A","contentMarkdown":""}},
                                  {"clientMutationId":"c-stand-b","resourceType":"NOTE","resourceId":"%s","mutationType":"CREATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","noteKind":"STANDALONE","title":"他科笔记","contentMarkdown":"Systems"}}
                                ]}
                                """.formatted(owner.serverDeviceId(), standaloneAId, subjectA.id(), standaloneBId, subjectB.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[1].decision").value("APPLIED"));

        // Snapshot page includes all active notes
        mockMvc.perform(get("/api/sync/snapshot/pages")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .param("resourceType", "NOTE")
                        .param("limit", "20"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(4));

        // 4. User isolation across accounts
        assertThatThrownBy(() -> noteService.get(other.user().id(), fileAiId))
                .isInstanceOfSatisfying(DomainException.class, e -> assertThat(e.code()).isEqualTo("RESOURCE_NOT_FOUND"));
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, otherAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"hijack-1","resourceType":"NOTE","resourceId":"%s","mutationType":"UPDATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Hijack","contentMarkdown":"x"}}
                                ]}
                                """.formatted(other.serverDeviceId(), fileAiId, subjectA.id(), sourceA.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("REJECTED"))
                .andExpect(jsonPath("$.results[0].code").value("RESOURCE_NOT_FOUND"));

        // 5. Updating note after linked source is deleted succeeds and increments CAS version
        sourceService.delete(owner.user().id(), sourceA.id(), sourceA.version());
        mockMvc.perform(post("/api/sync/push")
                        .header(HttpHeaders.AUTHORIZATION, ownerAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"serverDeviceId":"%s","mutations":[
                                  {"clientMutationId":"u-file-1","resourceType":"NOTE","resourceId":"%s","mutationType":"UPDATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Lecture 1 定稿","contentMarkdown":"# Edited"}},
                                  {"clientMutationId":"u-file-stale","resourceType":"NOTE","resourceId":"%s","mutationType":"UPDATE","baseVersion":0,
                                   "payload":{"subjectId":"%s","sourceId":"%s","noteKind":"FILE_AI","title":"Stale","contentMarkdown":"x"}}
                                ]}
                                """.formatted(owner.serverDeviceId(), fileAiId, subjectA.id(), sourceA.id(),
                                fileAiId, subjectA.id(), sourceA.id())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].decision").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].current.version").value(1))
                .andExpect(jsonPath("$.results[1].decision").value("CONFLICT"))
                .andExpect(jsonPath("$.results[1].code").value("RESOURCE_VERSION_CONFLICT"));
        assertThat(noteService.get(owner.user().id(), fileAiId).title()).isEqualTo("Lecture 1 定稿");

        // Deleting subject cascades soft-deletion to subject notes
        subjectService.delete(owner.user().id(), subjectA.id(), subjectA.version());
        assertThatThrownBy(() -> noteService.get(owner.user().id(), fileAiId))
                .isInstanceOfSatisfying(DomainException.class, e -> assertThat(e.code()).isEqualTo("RESOURCE_NOT_FOUND"));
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

        // Paginated snapshot includes created note
        mockMvc.perform(get("/api/sync/snapshot/pages")
                        .header(HttpHeaders.AUTHORIZATION, bearer)
                        .param("resourceType", "NOTE"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.id == '%s')].title", noteId.toString()).value("力学错题本"));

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
