package com.auralis.app.ai;

import com.auralis.app.ai.internal.chat.ChatCitationProjector;
import com.auralis.app.ai.internal.persistence.ConversationEntity;
import com.auralis.app.ai.internal.persistence.ConversationRepository;
import com.auralis.app.ai.internal.persistence.MessageEntity;
import com.auralis.app.ai.internal.persistence.MessageRepository;
import com.auralis.app.ai.internal.persistence.ChatAttemptRepository;
import com.auralis.app.ai.internal.persistence.ChatAttemptEntity;
import com.auralis.app.ai.internal.persistence.ChatRunEntity;
import com.auralis.app.ai.internal.persistence.ChatRunRepository;
import com.auralis.app.shared.domain.ResourceDeletedEvent;
import com.auralis.app.shared.domain.ResourceType;
import com.auralis.app.shared.error.DomainException;
import org.springframework.context.event.EventListener;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class ConversationService {

    private final ConversationRepository conversationRepository;
    private final MessageRepository messageRepository;
    private final ChatAttemptRepository chatAttemptRepository;
    private final ChatRunRepository chatRunRepository;
    private final ObjectMapper objectMapper;
    private final ChatCitationProjector citationProjector;

    public ConversationService(ConversationRepository conversationRepository, MessageRepository messageRepository,
            ChatAttemptRepository chatAttemptRepository, ChatRunRepository chatRunRepository, ObjectMapper objectMapper) {
        this.conversationRepository = conversationRepository;
        this.messageRepository = messageRepository;
        this.chatAttemptRepository = chatAttemptRepository;
        this.chatRunRepository = chatRunRepository;
        this.objectMapper = objectMapper;
        this.citationProjector = new ChatCitationProjector(objectMapper);
    }

    @Transactional
    public ConversationView create(UUID userId, ConversationCommand command) {
        if (command.baseVersion() != 0) {
            throw new DomainException("VALIDATION_FAILED", "Create baseVersion must be 0");
        }
        String title = command.title() == null || command.title().isBlank() ? null : command.title().trim();
        String clientRequestId = normalizeClientRequestId(command.clientRequestId());
        if (clientRequestId != null) {
            Optional<ConversationEntity> existing = conversationRepository
                    .findByUserIdAndClientRequestId(userId, clientRequestId);
            if (existing.isPresent()) {
                return toView(existing.get(), List.of());
            }
        }
        ConversationEntity entity = new ConversationEntity(UUID.randomUUID(), userId, title, clientRequestId);
        entity.enableChatProtocolOne();
        return toView(conversationRepository.saveAndFlush(entity), List.of());
    }

    @Transactional(readOnly = true)
    public List<ConversationView> list(UUID userId) {
        return list(userId, null);
    }

    @Transactional(readOnly = true)
    public List<ConversationView> list(UUID userId, UUID subjectId) {
        List<ConversationEntity> candidates = subjectId == null
                ? conversationRepository.findAllByUserIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(userId)
                : conversationRepository.findAllByUserIdAndDeletedAtIsNullAndChatScopeStateOrderByUpdatedAtDescIdAsc(
                        userId, ChatConversationScopeState.BOUND);
        List<ConversationEntity> matched = candidates.stream()
                .filter(entity -> matchesSubjectFilter(entity, subjectId))
                .toList();
        if (matched.isEmpty()) {
            return List.of();
        }
        Map<UUID, ActiveChatRunView> activeRunsByConversationId = loadActiveRuns(userId, matched);
        return matched.stream()
                .map(entity -> toView(entity, List.of(), activeRunsByConversationId.get(entity.getId())))
                .toList();
    }

    @Transactional
    public ConversationView rename(UUID userId, UUID conversationId, long baseVersion, String rawTitle) {
        if (baseVersion < 0) {
            throw new DomainException("VALIDATION_FAILED", "baseVersion must not be negative");
        }
        String normalized = rawTitle == null ? "" : rawTitle.trim();
        if (normalized.isEmpty()) {
            throw new DomainException("VALIDATION_FAILED", "title is required");
        }
        if (normalized.length() > 240) {
            throw new DomainException("VALIDATION_FAILED", "title must not exceed 240 characters");
        }
        ConversationEntity entity = requireActiveForUpdate(userId, conversationId);
        requireVersion(entity, baseVersion);
        if (entity.getActiveChatRunId() != null) {
            throw new DomainException("CHAT_RUN_ACTIVE", "An active Chat run must settle before renaming this conversation");
        }
        entity.rename(normalized);
        return toView(conversationRepository.saveAndFlush(entity), List.of());
    }

    @Transactional(readOnly = true)
    public ConversationView get(UUID userId, UUID conversationId) {
        ConversationEntity entity = requireActive(userId, conversationId);
        requireChatProtocol(entity);
        List<MessageEntity> rawMessages = messageRepository
                .findAllByConversationIdAndUserIdOrderByMessageSequenceAsc(conversationId, userId);
        for (MessageEntity message : rawMessages) {
            if (!Short.valueOf((short) 1).equals(message.getChatProtocolVersion())) {
                throw new DomainException("CHAT_PROTOCOL_UNSUPPORTED", "Conversation contains messages from an unsupported Chat protocol");
            }
        }
        Map<UUID, ChatAttemptEntity> attemptsByReplyId = Map.of();
        if (!rawMessages.isEmpty()) {
            List<UUID> messageIds = rawMessages.stream().map(MessageEntity::getId).toList();
            attemptsByReplyId = chatAttemptRepository.findAllByUserIdAndReplyMessageIdIn(userId, messageIds).stream()
                    .filter(attempt -> attempt.getReplyMessageId() != null)
                    .collect(Collectors.toMap(
                            ChatAttemptEntity::getReplyMessageId,
                            Function.identity(),
                            (first, second) -> second));
        }
        Map<UUID, ChatAttemptEntity> finalAttemptsByReplyId = attemptsByReplyId;
        List<MessageView> messages = rawMessages.stream()
                .map(message -> toView(message, finalAttemptsByReplyId.get(message.getId())))
                .toList();
        return toView(entity, messages);
    }

    @Transactional
    public void delete(UUID userId, UUID conversationId, long baseVersion) {
        if (baseVersion < 0) {
            throw new DomainException("VALIDATION_FAILED", "baseVersion must not be negative");
        }
        ConversationEntity entity = requireActiveForUpdate(userId, conversationId);
        requireVersion(entity, baseVersion);
        if (entity.getActiveChatRunId() != null) {
            throw new DomainException("CHAT_RUN_ACTIVE", "An active Chat run must settle before deleting this conversation");
        }
        entity.softDelete();
        conversationRepository.saveAndFlush(entity);
    }

    /**
     * Runs strictly before SourceService.onSubjectDeleted so Subject deletion
     * acquires conversation row locks before source row locks, matching ChatRuntimePersistenceService.
     */
    @EventListener
    @Order(Ordered.LOWEST_PRECEDENCE - 2)
    @Transactional
    public void onSubjectDeleted(ResourceDeletedEvent event) {
        if (event.resourceType() != ResourceType.SUBJECT) {
            return;
        }
        conversationRepository.findAllForUpdateByUserIdAndDeletedAtIsNullAndChatScopeStateOrderByIdAsc(
                        event.userId(), ChatConversationScopeState.BOUND)
                .forEach(conversation -> {
                    ChatConversationScope scope = parseScopeLenient(conversation);
                    if (scope != null && event.resourceId().equals(scope.subjectId())) {
                        settleActiveRunForDeletedConversation(conversation);
                        conversation.softDelete();
                        conversationRepository.saveAndFlush(conversation);
                    }
                });
    }

    private void settleActiveRunForDeletedConversation(ConversationEntity conversation) {
        UUID activeRunId = conversation.getActiveChatRunId();
        if (activeRunId == null) {
            return;
        }
        ChatRunEntity run = chatRunRepository
                .findForUpdate(activeRunId, conversation.getUserId(), conversation.getId())
                .orElse(null);
        if (run != null) {
            UUID currentAttemptId = run.getCurrentAttemptId();
            if (currentAttemptId != null) {
                ChatAttemptEntity attempt = chatAttemptRepository
                        .findForUpdate(currentAttemptId, run.getId(), conversation.getUserId())
                        .orElse(null);
                if (attempt != null && isNonTerminalChatStatus(attempt.getStatus())) {
                    UUID replyId = attempt.getAllocatedReplyMessageId();
                    if (!messageRepository.existsById(replyId)) {
                        MessageEntity reply = new MessageEntity(
                                replyId,
                                conversation.getId(),
                                conversation.getUserId(),
                                conversation.allocateNextMessageSequence(),
                                AiMessageRole.ASSISTANT,
                                AiMessageStatus.FAILED,
                                "",
                                null,
                                "CHAT_CONTEXT_UNAVAILABLE",
                                null,
                                null,
                                run.getUserMessageId());
                        reply.enableChatProtocolOne();
                        messageRepository.saveAndFlush(reply);
                    }
                    attempt.completeMessage(replyId, "FAILED", "CHAT_CONTEXT_UNAVAILABLE");
                    chatAttemptRepository.saveAndFlush(attempt);
                }
            }
            if (isNonTerminalChatStatus(run.getStatus())) {
                run.mark("FAILED");
                chatRunRepository.saveAndFlush(run);
            }
        }
        conversation.releaseChatRun(activeRunId, conversation.getChatFence());
    }

    private boolean isNonTerminalChatStatus(String status) {
        return "PENDING".equals(status)
                || "RUNNING".equals(status)
                || "CANCEL_REQUESTED".equals(status)
                || "UNKNOWN".equals(status);
    }

    private ChatConversationScope parseScopeLenient(ConversationEntity entity) {
        if (entity.getChatScopeState() != ChatConversationScopeState.BOUND || entity.getChatScopeJson() == null) {
            return null;
        }
        try {
            return objectMapper.readValue(entity.getChatScopeJson(), ChatConversationScope.class);
        } catch (RuntimeException exception) {
            return null;
        }
    }


    private ConversationEntity requireActive(UUID userId, UUID conversationId) {
        return conversationRepository.findByIdAndUserIdAndDeletedAtIsNull(conversationId, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Conversation was not found"));
    }

    private ConversationEntity requireActiveForUpdate(UUID userId, UUID conversationId) {
        return conversationRepository.findForUpdateByIdAndUserIdAndDeletedAtIsNull(conversationId, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Conversation was not found"));
    }

    private String normalizeClientRequestId(String clientRequestId) {
        if (clientRequestId == null || clientRequestId.isBlank()) {
            return null;
        }
        String normalized = clientRequestId.trim();
        if (normalized.length() > 128) {
            throw new DomainException("VALIDATION_FAILED", "clientRequestId is too long");
        }
        return normalized;
    }

    private ConversationView toView(ConversationEntity entity, List<MessageView> messages) {
        return toView(entity, messages, activeRun(entity));
    }

    private ConversationView toView(ConversationEntity entity, List<MessageView> messages, ActiveChatRunView activeRunView) {
        return new ConversationView(entity.getId(), entity.getTitle(), messages,
                entity.getCreatedAt(), entity.getUpdatedAt(), entity.getDeletedAt(), entity.getVersion(),
                entity.getChatProtocolVersion(),
                Short.valueOf((short) 1).equals(entity.getChatProtocolVersion()), activeRunView,
                entity.getChatScopeState(), chatScope(entity));
    }

    private boolean matchesSubjectFilter(ConversationEntity entity, UUID subjectId) {
        if (subjectId == null) {
            return true;
        }
        ChatConversationScope scope = chatScope(entity);
        return scope != null && subjectId.equals(scope.subjectId());
    }

    private ChatConversationScope chatScope(ConversationEntity entity) {
        if (entity.getChatScopeState() != ChatConversationScopeState.BOUND || entity.getChatScopeJson() == null) return null;
        try { return objectMapper.readValue(entity.getChatScopeJson(), ChatConversationScope.class); }
        catch (RuntimeException exception) {
            throw new DomainException("CHAT_CONTEXT_UNAVAILABLE", "Chat conversation scope is unavailable");
        }
    }

    private Map<UUID, ActiveChatRunView> loadActiveRuns(UUID userId, List<ConversationEntity> conversations) {
        List<UUID> runIds = conversations.stream()
                .filter(entity -> Short.valueOf((short) 1).equals(entity.getChatProtocolVersion()))
                .map(ConversationEntity::getActiveChatRunId)
                .filter(Objects::nonNull)
                .distinct()
                .toList();
        if (runIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, ChatRunEntity> runsById = chatRunRepository.findAllByUserIdAndIdIn(userId, runIds).stream()
                .collect(Collectors.toMap(ChatRunEntity::getId, Function.identity()));
        List<UUID> attemptIds = runsById.values().stream()
                .map(ChatRunEntity::getCurrentAttemptId)
                .filter(Objects::nonNull)
                .distinct()
                .toList();
        Map<UUID, ChatAttemptEntity> attemptsById = attemptIds.isEmpty()
                ? Map.of()
                : chatAttemptRepository.findAllByUserIdAndIdIn(userId, attemptIds).stream()
                        .collect(Collectors.toMap(ChatAttemptEntity::getId, Function.identity()));
        Map<UUID, ActiveChatRunView> views = new HashMap<>();
        for (ConversationEntity conversation : conversations) {
            ChatRunEntity run = conversation.getActiveChatRunId() == null ? null : runsById.get(conversation.getActiveChatRunId());
            if (run == null || !conversation.getId().equals(run.getConversationId()) || run.getCurrentAttemptId() == null) {
                continue;
            }
            ChatAttemptEntity attempt = attemptsById.get(run.getCurrentAttemptId());
            if (attempt == null || !run.getId().equals(attempt.getRunId())) {
                continue;
            }
            views.put(conversation.getId(), toActiveRunView(run, attempt));
        }
        return views;
    }

    private ActiveChatRunView activeRun(ConversationEntity conversation) {
        if (conversation.getActiveChatRunId() == null
                || !Short.valueOf((short) 1).equals(conversation.getChatProtocolVersion())) return null;
        ChatRunEntity run = chatRunRepository.findByIdAndUserIdAndConversationId(
                conversation.getActiveChatRunId(), conversation.getUserId(), conversation.getId()).orElse(null);
        if (run == null || run.getCurrentAttemptId() == null) return null;
        ChatAttemptEntity attempt = chatAttemptRepository.findByIdAndRunIdAndUserId(
                run.getCurrentAttemptId(), run.getId(), conversation.getUserId()).orElse(null);
        if (attempt == null) return null;
        return toActiveRunView(run, attempt);
    }

    private ActiveChatRunView toActiveRunView(ChatRunEntity run, ChatAttemptEntity attempt) {
        try {
            var type = new TypeReference<List<java.util.Map<String, Object>>>() {};
            List<java.util.Map<String, Object>> parts = objectMapper.readValue(attempt.getPublicPartsJson(), type);
            List<java.util.Map<String, Object>> trace = objectMapper.readValue(attempt.getToolTraceJson(), type);
            return new ActiveChatRunView(run.getId(), run.getUserMessageId(), run.getCurrentAttemptId(),
                    run.getCurrentReplyMessageId(), run.getStatus(), true, parts, trace, run.getUpdatedAt());
        } catch (RuntimeException exception) {
            throw new DomainException("CHAT_SNAPSHOT_UNAVAILABLE", "Chat snapshot is unavailable");
        }
    }

    private void requireVersion(ConversationEntity entity, long baseVersion) {
        if (entity.getVersion() != baseVersion) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Conversation version does not match",
                    toView(entity, List.of()));
        }
    }

    private MessageView toView(MessageEntity entity, ChatAttemptEntity attempt) {
        List<java.util.Map<String, Object>> parts = List.of();
        List<ChatCitationView> citations = List.of();
        if (attempt != null) {
            try {
                parts = objectMapper.readValue(attempt.getPublicPartsJson(),
                        new TypeReference<List<java.util.Map<String, Object>>>() {});
            } catch (RuntimeException exception) {
                throw new DomainException("CHAT_SNAPSHOT_UNAVAILABLE", "Chat snapshot is unavailable");
            }
            if (entity.getRole() == AiMessageRole.ASSISTANT) {
                citations = citationProjector.projectFromJson(attempt.getPrivateToolEvidenceJson());
            }
        }
        return new MessageView(entity.getId(), entity.getMessageSequence(), entity.getRole(), entity.getStatus(),
                entity.getContent(), entity.getModel(), entity.getErrorCode(), entity.getCreatedAt(), parts,
                entity.getChatProtocolVersion(), citations);
    }

    private void requireChatProtocol(ConversationEntity entity) {
        if (!Short.valueOf((short) 1).equals(entity.getChatProtocolVersion())) {
            throw new DomainException("CHAT_PROTOCOL_UNSUPPORTED", "This conversation cannot be displayed by Chat protocol 1");
        }
    }
}
