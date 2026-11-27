package com.auralis.app.ai.internal.chat;

import com.auralis.app.AuralisApplication;
import com.auralis.app.ai.AiMessageCommand;
import com.auralis.app.ai.AiMessageRole;
import com.auralis.app.ai.AiMessageStatus;
import com.auralis.app.ai.AiProviderType;
import com.auralis.app.ai.ChatCitationView;
import com.auralis.app.ai.ConversationCommand;
import com.auralis.app.ai.ConversationService;
import com.auralis.app.ai.ConversationView;
import com.auralis.app.ai.internal.persistence.ChatAttemptRepository;
import com.auralis.app.ai.internal.persistence.ChatRunRepository;
import com.auralis.app.ai.internal.persistence.ConversationEntity;
import com.auralis.app.ai.internal.persistence.ConversationRepository;
import com.auralis.app.ai.internal.persistence.MessageEntity;
import com.auralis.app.ai.internal.persistence.MessageRepository;
import com.auralis.app.ai.retrieval.ReadingContext;
import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.source.SourceCommand;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceType;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.support.AuthTestAccounts;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
@AutoConfigureMockMvc
class ChatCitationsAndHistoryTests {

    @Autowired private MockMvc mockMvc;
    @Autowired private IdentityService identityService;
    @Autowired private SubjectService subjectService;
    @Autowired private SourceService sourceService;
    @Autowired private ConversationService conversationService;
    @Autowired private ConversationRepository conversationRepository;
    @Autowired private MessageRepository messageRepository;
    @Autowired private ChatRunRepository chatRunRepository;
    @Autowired private ChatAttemptRepository chatAttemptRepository;
    @Autowired private ChatRuntimePersistenceService persistenceService;
    @Autowired private ObjectMapper objectMapper;

    @Test
    void projectsDeduplicatedSourceCitationsWithoutChunkOrExcerptLeak() throws Exception {
        ChatCitationProjector projector = new ChatCitationProjector(objectMapper);
        UUID srcA = UUID.randomUUID();
        UUID srcB = UUID.randomUUID();
        UUID srcC = UUID.randomUUID();

        String evidenceJson = objectMapper.writeValueAsString(List.of(
                new ChatToolEvidence("iter-1", 0, 0, "c0", "list_sources", "{}",
                        objectMapper.writeValueAsString(java.util.Map.of("items", List.of(
                                java.util.Map.of("sourceId", srcC.toString(), "title", "目录讲义C.pdf"),
                                java.util.Map.of("sourceId", UUID.randomUUID().toString(), "title", "未阅读材料.pdf")))),
                        "COMPLETED", List.of()),
                new ChatToolEvidence("iter-1", 0, 1, "c1", "search", "{}",
                        objectMapper.writeValueAsString(java.util.Map.of("evidence", List.of(
                                java.util.Map.of("sourceId", srcA.toString(), "chunkId", UUID.randomUUID().toString(),
                                        "ordinal", 1, "title", "算法导论.pdf", "excerpt", "PRIVATE EXCERPT A"),
                                java.util.Map.of("sourceId", srcA.toString(), "chunkId", UUID.randomUUID().toString(),
                                        "ordinal", 2, "title", "算法导论.pdf", "excerpt", "PRIVATE EXCERPT A2")))),
                        "COMPLETED", List.of()),
                new ChatToolEvidence("iter-1", 0, 2, "c2", "read_source_excerpt", "{}",
                        objectMapper.writeValueAsString(java.util.Map.of(
                                "sourceId", srcB.toString(), "chunkId", UUID.randomUUID().toString(),
                                "ordinal", 3, "title", "操作系统笔记.md", "excerpt", "PRIVATE EXCERPT B")),
                        "COMPLETED", List.of()),
                new ChatToolEvidence("iter-1", 0, 3, "c3", "read_source_overview", "{}",
                        objectMapper.writeValueAsString(java.util.Map.of(
                                "status", "AVAILABLE", "sourceId", srcC.toString(),
                                "overview", "continued overview chunk without heading", "offset", 100)),
                        "COMPLETED", List.of()),
                new ChatToolEvidence("iter-1", 0, 4, "c4", "read_source_overview", "{}",
                        objectMapper.writeValueAsString(java.util.Map.of(
                                "status", "UNAVAILABLE", "sourceId", UUID.randomUUID().toString(), "overview", "")),
                        "COMPLETED", List.of())
        ));

        List<ChatCitationView> citations = projector.projectFromJson(evidenceJson);
        assertThat(citations).containsExactly(
                new ChatCitationView(srcA, "算法导论.pdf"),
                new ChatCitationView(srcB, "操作系统笔记.md"),
                new ChatCitationView(srcC, "目录讲义C.pdf"));
        String serialized = objectMapper.writeValueAsString(citations);
        assertThat(serialized).doesNotContain("PRIVATE EXCERPT", "chunkId", "未阅读材料.pdf");
    }

    @Test
    void supportsAutoTitleSubjectFilteringRenameAndHistoryCitations() throws Exception {
        AuthResult auth = AuthTestAccounts.register(identityService, "chat-hist-" + UUID.randomUUID(),
                "StrongPass!123", new DeviceCommand("chat-hist-dev-" + UUID.randomUUID(), "Test Device", DevicePlatform.WEB));
        String bearer = "Bearer " + auth.tokens().accessToken();
        UUID userId = auth.user().id();

        var subjectA = subjectService.create(userId, new SubjectCommand("数学分析", null, null, "1"));
        var subjectB = subjectService.create(userId, new SubjectCommand("线性代数", null, null, "2"));
        var srcA = sourceService.create(userId, new SourceCommand(
                subjectA.id(), SourceType.TEXT, "极限与连续.md", null, null, "epsilon-delta definition", null));

        // Blank-titled conversation receives auto-title on first turn admit and binds to subjectA
        ConversationView convA = conversationService.create(userId, new ConversationCommand(null, 0L));
        ConversationView convB = conversationService.create(userId, new ConversationCommand("固定自定义标题", 0L));

        ReadingContext ctxA = new ReadingContext(null, subjectA.id(), ReadingContext.RetrievalMode.SUBJECT, List.of());
        ReadingContext ctxB = new ReadingContext(null, subjectB.id(), ReadingContext.RetrievalMode.SUBJECT, List.of());
        var profile = new ChatRuntimePersistenceService.ExecutionProfile(AiProviderType.OPENAI_COMPATIBLE, "gpt-test", "hash");

        var admitA = persistenceService.admit(userId, new AiMessageCommand(
                1, "turn", convA.id(), "req-a-" + UUID.randomUUID(),
                "  请解释   柯西收敛准则的\n核心证明思路   ", ctxA, null, null, null, null, null), profile);
        persistenceService.admit(userId, new AiMessageCommand(
                1, "turn", convB.id(), "req-b-" + UUID.randomUUID(),
                "特征值分解怎么算", ctxB, null, null, null, null, null), profile);

        String evidenceJson = objectMapper.writeValueAsString(List.of(
                new ChatToolEvidence("iter-1", 0, 0, "call-1", "read_source_excerpt", "{}",
                        objectMapper.writeValueAsString(java.util.Map.of(
                                "sourceId", srcA.id().toString(),
                                "chunkId", UUID.randomUUID().toString(),
                                "ordinal", 0,
                                "title", "极限与连续.md",
                                "excerpt", "secret body")),
                        "COMPLETED", List.of())));
        assertThat(persistenceService.claim(userId, convA.id(), admitA.run().getId(),
                admitA.attempt().getId(), admitA.run().getFenceVersion()))
                .isEqualTo(ChatRuntimePersistenceService.ClaimResult.CLAIMED);
        persistenceService.checkpoint(userId, convA.id(), admitA.run().getId(), admitA.attempt().getId(),
                admitA.run().getFenceVersion(), java.util.Map.of(), "[]", "[]", 1L, evidenceJson);
        persistenceService.finish(userId, convA.id(), admitA.run().getId(), admitA.attempt().getId(),
                admitA.run().getFenceVersion(), java.util.Map.of(), "COMPLETED", "[]", "[]", 2L,
                "柯西收敛准则的核心是完备性。", "gpt-test", null);

        // Auto-title populated for blank conversation; explicit title kept on convB
        ConversationView loadedA = conversationService.get(userId, convA.id());
        assertThat(loadedA.title()).isEqualTo("请解释 柯西收敛准则的 核心证明思路");
        assertThat(loadedA.messages()).hasSize(2);
        assertThat(loadedA.messages().get(1).citations())
                .containsExactly(new ChatCitationView(srcA.id(), "极限与连续.md"));
        assertThat(conversationService.get(userId, convB.id()).title()).isEqualTo("固定自定义标题");

        // Subject filter returns only matching bound subject conversations
        mockMvc.perform(get("/api/ai/conversations")
                        .header(HttpHeaders.AUTHORIZATION, bearer)
                        .param("subjectId", subjectA.id().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(convA.id().toString()));

        // While convB still has an active PENDING run, rename returns 409/CHAT_RUN_ACTIVE; once released, PATCH succeeds
        ConversationEntity convBEntity = conversationRepository.findById(convB.id()).orElseThrow();
        mockMvc.perform(patch("/api/ai/conversations/{conversationId}", convB.id())
                        .header(HttpHeaders.AUTHORIZATION, bearer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"title":"新会话标题","baseVersion":%d}
                                """.formatted(convBEntity.getVersion())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CHAT_RUN_ACTIVE"));

        mockMvc.perform(patch("/api/ai/conversations/{conversationId}", convA.id())
                        .header(HttpHeaders.AUTHORIZATION, bearer)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"title":"柯西准则专题探讨","baseVersion":%d}
                                """.formatted(loadedA.version())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("柯西准则专题探讨"));
    }
}
