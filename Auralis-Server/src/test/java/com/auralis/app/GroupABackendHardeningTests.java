package com.auralis.app;

import com.auralis.app.ai.ConversationCommand;
import com.auralis.app.ai.ConversationService;
import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.note.NoteCommand;
import com.auralis.app.note.NoteKind;
import com.auralis.app.note.NoteService;
import com.auralis.app.note.NoteView;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.source.SourceCommand;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceType;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.support.AuthTestAccounts;
import org.flywaydb.core.Flyway;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class, properties = {
        "auralis.ai.enabled=false",
        "auralis.ai.generation.base-url=https://example.invalid",
        "auralis.ai.generation.model=group-a-test",
        "auralis.ai.generation.api-key=test-only"
})
@ActiveProfiles("test")
@AutoConfigureMockMvc
class GroupABackendHardeningTests {

    private static final String PASSWORD = "correct horse battery staple";

    @Autowired private MockMvc mockMvc;
    @Autowired private ObjectMapper objectMapper;
    @Autowired private IdentityService identityService;
    @Autowired private SubjectService subjectService;
    @Autowired private SourceService sourceService;
    @Autowired private NoteService noteService;
    @Autowired private ConversationService conversationService;

    @Test
    void corsPreflightAllowsPatchOnConversationRoutes() throws Exception {
        mockMvc.perform(options("/api/ai/conversations/" + UUID.randomUUID())
                        .header(HttpHeaders.ORIGIN, "http://localhost:5173")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "PATCH"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:5173"))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_METHODS, Matchers.containsString("PATCH")));
    }

    @Test
    void chatStreamRejectsNonReadySelectedSourceWith409Conflict() throws Exception {
        AuthResult owner = register("groupa-chat-not-ready");
        var subject = subjectService.create(owner.user().id(), new SubjectCommand("Physics", null, null, "001"));
        var pendingSource = sourceService.create(owner.user().id(), new SourceCommand(
                subject.id(), SourceType.TEXT, "Pending source", null, null, "pending content", null));
        var conversation = conversationService.create(owner.user().id(), new ConversationCommand("Chat", 0L));

        String payload = objectMapper.writeValueAsString(Map.of(
                "protocolVersion", 1,
                "action", "turn",
                "conversationId", conversation.id(),
                "requestId", "req-" + UUID.randomUUID(),
                "content", "Summarize this source",
                "readingContext", Map.of(
                        "subjectId", subject.id(),
                        "retrievalMode", "SELECTED_SOURCES",
                        "sourceIds", List.of(pendingSource.id())
                )
        ));

        mockMvc.perform(post("/api/ai/messages/stream")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + owner.tokens().accessToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SOURCE_NOT_READY"));
    }

    @Test
    void sourceMovePropagatesToAllActiveLinkedNotesAndRestoreRevalidatesSourceState() {
        AuthResult owner = register("groupa-note-restore");
        UUID userId = owner.user().id();
        var subjectA = subjectService.create(userId, new SubjectCommand("Subject A", null, null, "001"));
        var subjectB = subjectService.create(userId, new SubjectCommand("Subject B", null, null, "002"));

        var movableSource = sourceService.create(userId, new SourceCommand(
                subjectA.id(), SourceType.TEXT, "Movable source", null, null, "source body", null));
        NoteView fileAiNote = noteService.create(userId, new NoteCommand(
                subjectA.id(), movableSource.id(), NoteKind.FILE_AI, "AI Summary", "# summary", null));
        NoteView standaloneNote = noteService.create(userId, new NoteCommand(
                subjectA.id(), movableSource.id(), NoteKind.STANDALONE, "Reading note", "active", null));
        NoteView deletedWhileLinked = noteService.create(userId, new NoteCommand(
                subjectA.id(), movableSource.id(), NoteKind.STANDALONE, "Deleted note", "archived", null));
        noteService.delete(userId, deletedWhileLinked.id(), deletedWhileLinked.version());
        NoteView deletedBeforeMove = noteService.listSnapshotPage(userId, null, 20).stream()
                .filter(note -> note.id().equals(deletedWhileLinked.id()))
                .findFirst().orElseThrow();

        sourceService.update(userId, movableSource.id(), movableSource.version(), new SourceCommand(
                subjectB.id(), SourceType.TEXT, "Movable source", null, null, "source body", null));

        assertThat(noteService.get(userId, fileAiNote.id()).subjectId()).isEqualTo(subjectB.id());
        assertThat(noteService.get(userId, standaloneNote.id()).subjectId()).isEqualTo(subjectB.id());
        assertThatThrownBy(() -> noteService.restore(userId, deletedBeforeMove.id(), deletedBeforeMove.version()))
                .isInstanceOf(DomainException.class)
                .satisfies(ex -> assertThat(((DomainException) ex).code()).isEqualTo("RESOURCE_VERSION_CONFLICT"));

        var deletableSource = sourceService.create(userId, new SourceCommand(
                subjectA.id(), SourceType.TEXT, "Deletable source", null, null, "body", null));
        NoteView linkedToDeletedSource = noteService.create(userId, new NoteCommand(
                subjectA.id(), deletableSource.id(), NoteKind.STANDALONE, "Orphan note", "text", null));
        noteService.delete(userId, linkedToDeletedSource.id(), linkedToDeletedSource.version());
        NoteView deletedBeforeSourceDelete = noteService.listSnapshotPage(userId, null, 20).stream()
                .filter(note -> note.id().equals(linkedToDeletedSource.id()))
                .findFirst().orElseThrow();
        sourceService.delete(userId, deletableSource.id(), deletableSource.version());

        assertThatThrownBy(() -> noteService.restore(
                userId, deletedBeforeSourceDelete.id(), deletedBeforeSourceDelete.version()))
                .isInstanceOf(DomainException.class)
                .satisfies(ex -> assertThat(((DomainException) ex).code()).isEqualTo("RESOURCE_NOT_FOUND"));
    }

    @Test
    void v51DeterministicallyDeduplicatesActiveCaseInsensitiveSubjectNamesWithoutCollidingWithExistingSuffix() {
        SingleConnectionDataSource dataSource = new SingleConnectionDataSource(
                "jdbc:h2:mem:v51dedupe" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1", "sa", "", true);
        try {
            JdbcTemplate jdbc = new JdbcTemplate(dataSource);
            Flyway.configure().dataSource(dataSource).target("50").load().migrate();

            UUID userId = UUID.randomUUID();
            jdbc.update(
                    "INSERT INTO users (id, username, normalized_username, password_hash, status) VALUES (?, ?, ?, ?, ?)",
                    userId, "dedupe@example.test", "dedupe@example.test", "hash", "ACTIVE");

            UUID firstMathId = UUID.randomUUID();
            UUID lowerMathId = UUID.randomUUID();
            UUID mathTwoId = UUID.randomUUID();
            UUID deletedMathId = UUID.randomUUID();

            jdbc.update(
                    "INSERT INTO subjects (id, user_id, name, sort_key, created_at, updated_at, deleted_at) "
                            + "VALUES (?, ?, ?, '1', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:01Z', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:01Z', NULL)",
                    firstMathId, userId, "Math");
            jdbc.update(
                    "INSERT INTO subjects (id, user_id, name, sort_key, created_at, updated_at, deleted_at) "
                            + "VALUES (?, ?, ?, '2', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:02Z', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:02Z', NULL)",
                    lowerMathId, userId, "math");
            jdbc.update(
                    "INSERT INTO subjects (id, user_id, name, sort_key, created_at, updated_at, deleted_at) "
                            + "VALUES (?, ?, ?, '3', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:03Z', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:03Z', NULL)",
                    mathTwoId, userId, "Math (2)");
            jdbc.update(
                    "INSERT INTO subjects (id, user_id, name, sort_key, created_at, updated_at, deleted_at) "
                            + "VALUES (?, ?, ?, '4', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:04Z', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:04Z', TIMESTAMP WITH TIME ZONE '2026-01-01 00:00:05Z')",
                    deletedMathId, userId, "Math");

            Flyway.configure().dataSource(dataSource).load().migrate();

            assertThat(jdbc.queryForObject("SELECT name FROM subjects WHERE id = ?", String.class, firstMathId))
                    .isEqualTo("Math");
            assertThat(jdbc.queryForObject("SELECT name FROM subjects WHERE id = ?", String.class, lowerMathId))
                    .isEqualTo("math (3)");
            assertThat(jdbc.queryForObject("SELECT name FROM subjects WHERE id = ?", String.class, mathTwoId))
                    .isEqualTo("Math (2)");
            assertThat(jdbc.queryForObject("SELECT name FROM subjects WHERE id = ?", String.class, deletedMathId))
                    .isEqualTo("Math");
        } finally {
            dataSource.destroy();
        }
    }

    private AuthResult register(String prefix) {
        return AuthTestAccounts.register(
                identityService,
                prefix + "-" + UUID.randomUUID() + "@example.test",
                PASSWORD,
                new DeviceCommand(prefix + "-dev-" + UUID.randomUUID(), "Test", DevicePlatform.WEB));
    }
}
