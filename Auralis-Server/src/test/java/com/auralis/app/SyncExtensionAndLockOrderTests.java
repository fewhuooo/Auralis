package com.auralis.app;

import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.knowledge.KnowledgeBlockCommand;
import com.auralis.app.knowledge.KnowledgeBlockContentHash;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.knowledge.KnowledgeBlockView;
import com.auralis.app.note.NoteCommand;
import com.auralis.app.note.NoteKind;
import com.auralis.app.note.NoteService;
import com.auralis.app.note.NoteView;
import com.auralis.app.realtime.RealtimeEventPublisher;
import com.auralis.app.realtime.RealtimeEventType;
import com.auralis.app.realtime.RealtimeEventView;
import com.auralis.app.relation.RelationCommand;
import com.auralis.app.relation.RelationNodeType;
import com.auralis.app.relation.RelationService;
import com.auralis.app.relation.RelationType;
import com.auralis.app.relation.RelationView;
import com.auralis.app.review.ReviewLifecycleDtos;
import com.auralis.app.review.ReviewLifecycleRating;
import com.auralis.app.review.ReviewLifecycleService;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.source.AssetUploadStatus;
import com.auralis.app.source.SourceCommand;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceType;
import com.auralis.app.source.SourceView;
import com.auralis.app.source.internal.persistence.AssetEntity;
import com.auralis.app.source.internal.persistence.AssetRepository;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.subject.SubjectView;
import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.sync.SyncResourceType;
import com.auralis.app.task.TaskCommand;
import com.auralis.app.task.TaskService;
import com.auralis.app.task.TaskStatus;
import com.auralis.app.task.TaskView;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
@AutoConfigureMockMvc
class SyncExtensionAndLockOrderTests {
    private static final String PASSWORD = "correct horse battery staple";

    @Autowired private MockMvc mockMvc;
    @Autowired private ObjectMapper objectMapper;
    @Autowired private IdentityService identityService;
    @Autowired private SubjectService subjectService;
    @Autowired private SourceService sourceService;
    @Autowired private AssetRepository assetRepository;
    @Autowired private KnowledgeBlockService knowledgeBlockService;
    @Autowired private TaskService taskService;
    @Autowired private NoteService noteService;
    @Autowired private RelationService relationService;
    @Autowired private ReviewLifecycleService reviewLifecycleService;
    @Autowired private RealtimeEventPublisher realtimeEventPublisher;

    @Test
    void snapshotPagesIterateAllSixResourceTypesIncludingSoftDeletedAndHydrateSourceAssetSize() throws Exception {
        Owner owner = registerOwner("sync-snapshot-pages");
        Owner otherOwner = registerOwner("sync-snapshot-other");
        subjectService.create(otherOwner.userId(), new SubjectCommand("Foreign Subject", null, null, "001"));

        SubjectView subject1 = subjectService.create(owner.userId(), new SubjectCommand("Subject 1", null, null, "001"));
        SubjectView subject2 = subjectService.create(owner.userId(), new SubjectCommand("Subject 2", null, null, "002"));
        SubjectView subject3 = subjectService.create(owner.userId(), new SubjectCommand("Subject Deleted", null, null, "003"));
        subjectService.delete(owner.userId(), subject3.id(), subject3.version());

        UUID assetId = UUID.randomUUID();
        assetRepository.saveAndFlush(new AssetEntity(
                assetId, owner.userId(), "users/" + owner.userId() + "/assets/" + assetId + ".pdf",
                "slides.pdf", 8192L, "application/pdf", "a".repeat(64), AssetUploadStatus.READY));

        SourceView fileSource = sourceService.create(owner.userId(), new SourceCommand(
                subject1.id(), SourceType.FILE, "Slides.pdf", assetId, null, null, "[]"));
        SourceView deletedSource = sourceService.create(owner.userId(), new SourceCommand(
                subject1.id(), SourceType.TEXT, "Old Notes", null, null, "hello", "[]"));
        sourceService.delete(owner.userId(), deletedSource.id(), deletedSource.version());

        KnowledgeBlockView block1 = knowledgeBlockService.create(owner.userId(),
                new KnowledgeBlockCommand(subject1.id(), fileSource.id(), "Block 1", "Body 1", null));
        KnowledgeBlockView block2 = knowledgeBlockService.create(owner.userId(),
                new KnowledgeBlockCommand(subject2.id(), null, "Block 2", "Body 2", null));
        KnowledgeBlockView block3 = knowledgeBlockService.create(owner.userId(),
                new KnowledgeBlockCommand(subject2.id(), null, "Block Deleted", "Body 3", null));
        knowledgeBlockService.delete(owner.userId(), block3.id(), block3.version());

        TaskView task1 = taskService.create(owner.userId(),
                new TaskCommand(subject1.id(), "Task 1", null, TaskStatus.TODO, null, null, null, "001"));
        TaskView task2 = taskService.create(owner.userId(),
                new TaskCommand(subject2.id(), "Task 2", null, TaskStatus.DONE, null, null, null, "002"));

        NoteView note1 = noteService.create(owner.userId(),
                new NoteCommand(subject1.id(), null, NoteKind.STANDALONE, "Note 1", "Content 1", null));
        NoteView note2 = noteService.create(owner.userId(),
                new NoteCommand(subject2.id(), null, NoteKind.STANDALONE, "Note 2", "Content 2", null));

        RelationView rel1 = relationService.create(owner.userId(), new RelationCommand(
                RelationNodeType.KNOWLEDGE_BLOCK, block1.id(),
                RelationNodeType.KNOWLEDGE_BLOCK, block2.id(),
                RelationType.RELATED_TO, "relates"));

        Map<SyncResourceType, List<JsonNode>> collected = new HashMap<>();
        String savedSubjectNextCursor = null;
        for (SyncResourceType type : SyncResourceType.values()) {
            List<JsonNode> items = new ArrayList<>();
            String cursor = null;
            int pages = 0;
            while (true) {
                var builder = get("/api/sync/snapshot/pages")
                        .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                        .param("resourceType", type.name())
                        .param("limit", "2");
                if (cursor != null) {
                    builder = builder.param("cursor", cursor);
                }
                String content = mockMvc.perform(builder)
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.resourceType").value(type.name()))
                        .andReturn().getResponse().getContentAsString();
                assertThat(content).doesNotContain("\"afterId\"").doesNotContain("\"truncated\"");
                JsonNode page = objectMapper.readTree(content);
                assertThat(page.path("latestCursor").asText()).isNotBlank();
                for (JsonNode item : page.path("items")) {
                    items.add(item);
                }
                pages++;
                if (!page.path("hasMore").asBoolean()) {
                    assertThat(page.path("nextCursor").isNull()).isTrue();
                    break;
                }
                cursor = page.path("nextCursor").asText();
                if (type == SyncResourceType.SUBJECT && savedSubjectNextCursor == null) {
                    savedSubjectNextCursor = cursor;
                }
            }
            assertThat(pages).isGreaterThanOrEqualTo(1);
            collected.put(type, items);
        }

        assertThat(collected.get(SyncResourceType.SUBJECT))
                .extracting(node -> node.path("id").asText())
                .containsExactlyInAnyOrder(subject1.id().toString(), subject2.id().toString(), subject3.id().toString());
        assertThat(collected.get(SyncResourceType.SUBJECT))
                .filteredOn(node -> node.path("id").asText().equals(subject3.id().toString()))
                .singleElement()
                .satisfies(node -> assertThat(node.path("deletedAt").asText()).isNotBlank());

        assertThat(collected.get(SyncResourceType.SOURCE))
                .extracting(node -> node.path("id").asText())
                .containsExactlyInAnyOrder(fileSource.id().toString(), deletedSource.id().toString());
        assertThat(collected.get(SyncResourceType.SOURCE))
                .filteredOn(node -> node.path("id").asText().equals(fileSource.id().toString()))
                .singleElement()
                .satisfies(node -> assertThat(node.path("assetSizeBytes").asLong()).isEqualTo(8192L));

        assertThat(collected.get(SyncResourceType.KNOWLEDGE_BLOCK))
                .extracting(node -> node.path("id").asText())
                .containsExactlyInAnyOrder(block1.id().toString(), block2.id().toString(), block3.id().toString());
        assertThat(collected.get(SyncResourceType.TASK))
                .extracting(node -> node.path("id").asText())
                .containsExactlyInAnyOrder(task1.id().toString(), task2.id().toString());
        assertThat(collected.get(SyncResourceType.NOTE))
                .extracting(node -> node.path("id").asText())
                .containsExactlyInAnyOrder(note1.id().toString(), note2.id().toString());
        assertThat(collected.get(SyncResourceType.RELATION))
                .extracting(node -> node.path("id").asText())
                .containsExactlyInAnyOrder(rel1.id().toString());

        // Reject malformed or mismatched-resource cursor.
        mockMvc.perform(get("/api/sync/snapshot/pages")
                        .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                        .param("resourceType", SyncResourceType.SUBJECT.name())
                        .param("cursor", "invalid-cursor"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
        assertThat(savedSubjectNextCursor).isNotBlank();
        mockMvc.perform(get("/api/sync/snapshot/pages")
                        .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                        .param("resourceType", SyncResourceType.TASK.name())
                        .param("cursor", savedSubjectNextCursor))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }

    @Test
    void focusSessionsAssignMonotonicUserSeqSupportAfterSeqPaginationAndEmitRealtimeEvent() throws Exception {
        Owner owner = registerOwner("focus-seq-owner");
        Owner otherOwner = registerOwner("focus-seq-other");

        List<RealtimeEventView> ownerEvents = new CopyOnWriteArrayList<>();
        try (AutoCloseable ignored = realtimeEventPublisher.subscribe(owner.userId(), ownerEvents::add)) {
            Instant baseEnd = Instant.now().minusSeconds(60);
            UUID firstClientId = UUID.randomUUID();
            String firstBody = focusBody(firstClientId, baseEnd.minusSeconds(1200), baseEnd.minusSeconds(600), 600, true);
            String firstResp = mockMvc.perform(post("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                            .contentType(MediaType.APPLICATION_JSON).content(firstBody))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.userSeq").value(1))
                    .andReturn().getResponse().getContentAsString();
            String firstId = objectMapper.readTree(firstResp).path("id").asText();

            // Idempotent replay preserves userSeq = 1 and does not publish a duplicate realtime event.
            mockMvc.perform(post("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                            .contentType(MediaType.APPLICATION_JSON).content(firstBody))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(firstId))
                    .andExpect(jsonPath("$.userSeq").value(1));

            mockMvc.perform(post("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(focusBody(UUID.randomUUID(), baseEnd.minusSeconds(500), baseEnd.minusSeconds(200), 300, true)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.userSeq").value(2));

            mockMvc.perform(post("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(focusBody(UUID.randomUUID(), baseEnd.minusSeconds(150), baseEnd.minusSeconds(30), 120, false)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.userSeq").value(3));

            // Other owner has independent sequence starting at 1.
            mockMvc.perform(post("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, otherOwner.authorization())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(focusBody(UUID.randomUUID(), baseEnd.minusSeconds(100), baseEnd.minusSeconds(10), 90, true)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.userSeq").value(1));

            assertThat(ownerEvents)
                    .filteredOn(event -> event.type() == RealtimeEventType.FOCUS_UPDATED)
                    .hasSize(3)
                    .extracting(RealtimeEventView::cursor)
                    .containsExactly(1L, 2L, 3L);

            mockMvc.perform(get("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                            .param("afterSeq", "0")
                            .param("limit", "2"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(2))
                    .andExpect(jsonPath("$.items[0].userSeq").value(1))
                    .andExpect(jsonPath("$.items[1].userSeq").value(2))
                    .andExpect(jsonPath("$.nextSeq").value(2))
                    .andExpect(jsonPath("$.hasMore").value(true));

            mockMvc.perform(get("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                            .param("afterSeq", "2")
                            .param("limit", "2"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(1))
                    .andExpect(jsonPath("$.items[0].userSeq").value(3))
                    .andExpect(jsonPath("$.nextSeq").value(3))
                    .andExpect(jsonPath("$.hasMore").value(false));

            mockMvc.perform(get("/api/focus-sessions")
                            .header(HttpHeaders.AUTHORIZATION, otherOwner.authorization())
                            .param("afterSeq", "0")
                            .param("limit", "10"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(1))
                    .andExpect(jsonPath("$.items[0].userSeq").value(1));
        }
    }

    @Test
    void reviewLifecycleChangesBatchHistoryPaginateAndIncludeSoftDeletedBlocks() throws Exception {
        Owner owner = registerOwner("review-changes-owner");
        Owner otherOwner = registerOwner("review-changes-other");

        SubjectView subject1 = subjectService.create(owner.userId(), new SubjectCommand("Review Subject 1", null, null, "001"));
        SubjectView subject2 = subjectService.create(owner.userId(), new SubjectCommand("Review Subject 2", null, null, "002"));
        KnowledgeBlockView block1 = knowledgeBlockService.create(owner.userId(),
                new KnowledgeBlockCommand(subject1.id(), null, "KB 1", "Body 1", null));
        KnowledgeBlockView block2 = knowledgeBlockService.create(owner.userId(),
                new KnowledgeBlockCommand(subject1.id(), null, "KB 2", "Body 2", null));
        KnowledgeBlockView block3 = knowledgeBlockService.create(owner.userId(),
                new KnowledgeBlockCommand(subject2.id(), null, "KB 3", "Body 3", null));

        SubjectView otherSubject = subjectService.create(otherOwner.userId(), new SubjectCommand("Other", null, null, "001"));
        KnowledgeBlockView otherBlock = knowledgeBlockService.create(otherOwner.userId(),
                new KnowledgeBlockCommand(otherSubject.id(), null, "Other KB", "Other body", null));

        Instant baseTime = Instant.now().minusSeconds(60);
        String hash1 = KnowledgeBlockContentHash.sha256(block1.content());
        String hash2 = KnowledgeBlockContentHash.sha256(block2.content());
        String hash3 = KnowledgeBlockContentHash.sha256(block3.content());
        String otherHash = KnowledgeBlockContentHash.sha256(otherBlock.content());

        var learn1 = reviewLifecycleService.completeLearning(owner.userId(), new ReviewLifecycleDtos.LearningCompletionRequest(
                UUID.randomUUID(), block1.id(), block1.version(), 0L, hash1, null, baseTime, true));
        UUID reviewId1 = UUID.randomUUID();
        var attempt1 = reviewLifecycleService.startAttempt(owner.userId(), new ReviewLifecycleDtos.ReviewAttemptRequest(
                UUID.randomUUID(), block1.id(), block1.version(), learn1.state().version(), hash1,
                reviewId1, ReviewLifecycleRating.GOOD, 25, baseTime.plusSeconds(5), false));
        var learn2 = reviewLifecycleService.completeLearning(owner.userId(), new ReviewLifecycleDtos.LearningCompletionRequest(
                UUID.randomUUID(), block2.id(), block2.version(), 0L, hash2, null, baseTime.plusSeconds(10), true));
        reviewLifecycleService.completeLearning(owner.userId(), new ReviewLifecycleDtos.LearningCompletionRequest(
                UUID.randomUUID(), block3.id(), block3.version(), 0L, hash3, null, baseTime.plusSeconds(15), true));
        reviewLifecycleService.completeLearning(otherOwner.userId(), new ReviewLifecycleDtos.LearningCompletionRequest(
                UUID.randomUUID(), otherBlock.id(), otherBlock.version(), 0L, otherHash, null, baseTime, true));

        // Update block2 content -> triggers onContentChanged & advances sync_seq after block3.
        KnowledgeBlockView updatedBlock2 = knowledgeBlockService.update(owner.userId(), block2.id(), block2.version(),
                new KnowledgeBlockCommand(subject1.id(), null, "KB 2", "Body 2 revised", null));

        // Soft-delete block1 and soft-delete subject2 (containing block3). Changes stream must STILL emit both!
        knowledgeBlockService.delete(owner.userId(), block1.id(), block1.version());
        subjectService.delete(owner.userId(), subject2.id(), subject2.version());

        // Confirm attempt1 is on deleted block1 via pre-delete sequence; changes endpoint still returns block1, block3, block2.
        String page1Raw = mockMvc.perform(get("/api/reviews/lifecycle/changes")
                        .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                        .param("afterSeq", "0")
                        .param("limit", "2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.hasMore").value(true))
                .andReturn().getResponse().getContentAsString();
        JsonNode page1 = objectMapper.readTree(page1Raw);
        long nextSeq = page1.path("nextSeq").asLong();
        assertThat(nextSeq).isGreaterThan(0L);

        String page2Raw = mockMvc.perform(get("/api/reviews/lifecycle/changes")
                        .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                        .param("afterSeq", Long.toString(nextSeq))
                        .param("limit", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.hasMore").value(false))
                .andReturn().getResponse().getContentAsString();
        JsonNode page2 = objectMapper.readTree(page2Raw);

        List<JsonNode> allItems = new ArrayList<>();
        page1.path("items").forEach(allItems::add);
        page2.path("items").forEach(allItems::add);

        assertThat(allItems)
                .extracting(item -> item.path("history").path("knowledgeBlockId").asText())
                .containsExactly(block1.id().toString(), block3.id().toString(), updatedBlock2.id().toString());
        assertThat(allItems.get(0).path("history").path("commands").size()).isEqualTo(2);
        assertThat(allItems.get(0).path("history").path("effectiveReviews").size()).isEqualTo(1);
        assertThat(allItems.get(0).path("history").path("knowledgeBlockVersion").asLong())
                .isEqualTo(block1.version() + 1L);
        assertThat(allItems.get(0).path("history").path("state").path("pendingReviewId").asText())
                .isEqualTo(attempt1.state().pendingReviewId().toString());
        assertThat(allItems.get(1).path("history").path("knowledgeBlockVersion").asLong())
                .isEqualTo(block3.version() + 1L);
        assertThat(allItems.get(2).path("history").path("state").path("needsLearning").asBoolean()).isTrue();
        assertThat(allItems.get(2).path("history").path("knowledgeBlockVersion").asLong())
                .isEqualTo(updatedBlock2.version());

        // Cross-user isolation: otherOwner only sees their own 1 block.
        mockMvc.perform(get("/api/reviews/lifecycle/changes")
                        .header(HttpHeaders.AUTHORIZATION, otherOwner.authorization())
                        .param("afterSeq", "0")
                        .param("limit", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].history.knowledgeBlockId").value(otherBlock.id().toString()));
    }

    @Test
    void concurrentContentUpdatesAndReviewLifecycleMutationsRespectGlobalLockDagWithoutDeadlocks() throws Exception {
        Owner owner = registerOwner("lock-dag-owner");
        SubjectView subject = subjectService.create(owner.userId(), new SubjectCommand("DAG Subject", null, null, "001"));
        List<UUID> blockIds = new ArrayList<>();
        for (int index = 0; index < 4; index++) {
            KnowledgeBlockView created = knowledgeBlockService.create(owner.userId(),
                    new KnowledgeBlockCommand(subject.id(), null, "KB " + index, "Initial body " + index, null));
            String hash = KnowledgeBlockContentHash.sha256(created.content());
            reviewLifecycleService.completeLearning(owner.userId(), new ReviewLifecycleDtos.LearningCompletionRequest(
                    UUID.randomUUID(), created.id(), created.version(), 0L, hash, null,
                    Instant.now().minusSeconds(60), true));
            blockIds.add(created.id());
        }

        int workers = 6;
        CountDownLatch ready = new CountDownLatch(workers);
        CountDownLatch start = new CountDownLatch(1);
        try (ExecutorService pool = Executors.newFixedThreadPool(workers)) {
            List<Future<Throwable>> futures = new ArrayList<>();
            for (int workerIndex = 0; workerIndex < workers; workerIndex++) {
                final int idIndex = workerIndex;
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    start.await(5, TimeUnit.SECONDS);
                    try {
                        for (int iter = 0; iter < 8; iter++) {
                            UUID blockId = blockIds.get((idIndex + iter) % blockIds.size());
                            KnowledgeBlockView latest = knowledgeBlockService.get(owner.userId(), blockId);
                            if (idIndex % 2 == 0) {
                                try {
                                    knowledgeBlockService.update(owner.userId(), blockId, latest.version(),
                                            new KnowledgeBlockCommand(subject.id(), null, latest.title(),
                                                    "Body w" + idIndex + "-" + iter, null));
                                } catch (DomainException expectedConflict) {
                                    // CAS version conflict under contention is expected; deadlocks are not.
                                }
                            } else {
                                String hash = KnowledgeBlockContentHash.sha256(latest.content());
                                var hist = reviewLifecycleService.history(owner.userId(), blockId);
                                long baseVersion = hist.state() == null ? 0L : hist.state().version();
                                boolean stateAbsent = hist.state() == null;
                                try {
                                    if (stateAbsent || hist.state().needsLearning()) {
                                        reviewLifecycleService.completeLearning(owner.userId(),
                                                new ReviewLifecycleDtos.LearningCompletionRequest(
                                                        UUID.randomUUID(), blockId, latest.version(), baseVersion, hash,
                                                        null, Instant.now(), stateAbsent));
                                    } else {
                                        reviewLifecycleService.startAttempt(owner.userId(),
                                                new ReviewLifecycleDtos.ReviewAttemptRequest(
                                                        UUID.randomUUID(), blockId, latest.version(), baseVersion, hash,
                                                        UUID.randomUUID(), ReviewLifecycleRating.AGAIN, 10,
                                                        Instant.now(), false));
                                    }
                                } catch (DomainException expectedConflict) {
                                    // Expected optimistic/causal conflict under concurrent edits.
                                }
                            }
                        }
                        return null;
                    } catch (Throwable unexpected) {
                        return unexpected;
                    }
                }));
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            for (Future<Throwable> future : futures) {
                Throwable unexpected = future.get(30, TimeUnit.SECONDS);
                assertThat(unexpected).isNull();
            }
        }

        var page = reviewLifecycleService.changes(owner.userId(), 0L, 50);
        Set<Long> seenSeqs = new HashSet<>();
        for (var item : page.items()) {
            assertThat(seenSeqs.add(item.seq())).isTrue();
        }
        assertThat(page.items().size()).isEqualTo(blockIds.size());
    }

    @Test
    void invalidQueryParametersOnSyncStreamEndpointsReturn400ValidationFailed() throws Exception {
        Owner owner = registerOwner("sync-query-validation");
        String auth = owner.authorization();

        for (var req : List.of(
                get("/api/focus-sessions").param("afterSeq", "-1"),
                get("/api/focus-sessions").param("limit", "501"),
                get("/api/reviews/lifecycle/changes").param("afterSeq", "-1"),
                get("/api/reviews/lifecycle/changes").param("limit", "101"),
                get("/api/sync/snapshot/pages"),
                get("/api/sync/snapshot/pages").param("resourceType", "UNKNOWN_TYPE"),
                get("/api/sync/snapshot/pages").param("resourceType", "TASK").param("limit", "501"))) {
            mockMvc.perform(req.header(HttpHeaders.AUTHORIZATION, auth))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
        }
    }

    @Test
    void deleteCascadesDeferChangeLogCursorRecordingUntilAfterRelationCleanup() throws Exception {
        Owner owner = registerOwner("sync-delete-deferral");
        SubjectView subject1 = subjectService.create(owner.userId(), new SubjectCommand("Math", null, null, "001"));
        SubjectView subject2 = subjectService.create(owner.userId(), new SubjectCommand("Physics", null, null, "002"));
        TaskView standaloneTask = taskService.create(owner.userId(), new TaskCommand(
                subject2.id(), "Standalone Problem Set", null, TaskStatus.TODO, null, null, 30, null, "001"));
        TaskView cascadedTask = taskService.create(owner.userId(), new TaskCommand(
                subject1.id(), "Cascaded Problem Set", null, TaskStatus.TODO, null, null, 30, null, "002"));
        SourceView cascadedSource = sourceService.create(owner.userId(), new SourceCommand(
                subject1.id(), SourceType.TEXT, "Cascaded Text", null, null, "body", "[]"));
        KnowledgeBlockView cascadedBlock = knowledgeBlockService.create(owner.userId(), new KnowledgeBlockCommand(
                subject1.id(), cascadedSource.id(), "Cascaded Block", "Block body", null));
        NoteView cascadedNote = noteService.create(owner.userId(), new NoteCommand(
                subject1.id(), null, NoteKind.STANDALONE, "Cascaded Note", "Note body", null));

        relationService.create(owner.userId(), new RelationCommand(
                RelationNodeType.TASK, standaloneTask.id(), RelationNodeType.SUBJECT, subject2.id(),
                RelationType.RELATED_TO, "linked-standalone"));
        relationService.create(owner.userId(), new RelationCommand(
                RelationNodeType.SOURCE, cascadedSource.id(), RelationNodeType.SUBJECT, subject2.id(),
                RelationType.RELATED_TO, "linked-source"));
        relationService.create(owner.userId(), new RelationCommand(
                RelationNodeType.TASK, cascadedTask.id(), RelationNodeType.SUBJECT, subject2.id(),
                RelationType.RELATED_TO, "linked-task"));
        relationService.create(owner.userId(), new RelationCommand(
                RelationNodeType.KNOWLEDGE_BLOCK, cascadedBlock.id(), RelationNodeType.SUBJECT, subject2.id(),
                RelationType.RELATED_TO, "linked-block"));
        relationService.create(owner.userId(), new RelationCommand(
                RelationNodeType.SUBJECT, subject1.id(), RelationNodeType.SUBJECT, subject2.id(),
                RelationType.RELATED_TO, "pair"));

        String pullBefore = mockMvc.perform(get("/api/sync/pull")
                        .header(HttpHeaders.AUTHORIZATION, owner.authorization()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String cursorBefore = objectMapper.readTree(pullBefore).path("nextCursor").asText();

        taskService.delete(owner.userId(), standaloneTask.id(), standaloneTask.version());
        subjectService.delete(owner.userId(), subject1.id(), subject1.version());
        assertThat(relationService.list(owner.userId(), null, 200).items()).isEmpty();

        String pullAfter = mockMvc.perform(get("/api/sync/pull")
                        .header(HttpHeaders.AUTHORIZATION, owner.authorization())
                        .param("cursor", cursorBefore))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode changes = objectMapper.readTree(pullAfter).path("changes");
        List<String> deletedPairs = new ArrayList<>();
        for (JsonNode entry : changes) {
            deletedPairs.add(entry.path("resourceType").asText() + ":" + entry.path("mutationType").asText());
        }
        assertThat(deletedPairs).containsExactlyInAnyOrder(
                "TASK:DELETE", "RELATION:DELETE",
                "SUBJECT:DELETE", "SOURCE:DELETE", "KNOWLEDGE_BLOCK:DELETE", "NOTE:DELETE", "TASK:DELETE",
                "RELATION:DELETE", "RELATION:DELETE", "RELATION:DELETE", "RELATION:DELETE");
    }

    private String focusBody(UUID clientSessionId, Instant startedAt, Instant endedAt, int durationSeconds, boolean completed) {
        return "{\"clientSessionId\":\"" + clientSessionId + "\",\"taskId\":null,\"startedAt\":\"" + startedAt
                + "\",\"endedAt\":\"" + endedAt + "\",\"durationSeconds\":" + durationSeconds
                + ",\"completed\":" + completed + "}";
    }

    private Owner registerOwner(String prefix) {
        AuthResult result = AuthTestAccounts.register(identityService, prefix + "-" + UUID.randomUUID() + "@example.test",
                PASSWORD, new DeviceCommand("device-" + UUID.randomUUID(), "Test Device", DevicePlatform.WEB));
        return new Owner(result.user().id(), "Bearer " + result.tokens().accessToken());
    }

    private record Owner(UUID userId, String authorization) { }
}
