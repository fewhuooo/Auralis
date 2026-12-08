package com.auralis.app.ai.internal.chat;

import com.auralis.app.ai.internal.persistence.ChatAttemptEntity;
import com.auralis.app.ai.internal.persistence.ChatAttemptRepository;
import com.auralis.app.ai.internal.persistence.ChatRunRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.List;

/** Reconciles persisted attempts whose process-local execution cannot survive or has orphaned. */
@Component
public class ChatRuntimeRecoveryService {
    private static final Logger log = LoggerFactory.getLogger(ChatRuntimeRecoveryService.class);
    private static final List<String> ACTIVE_STATUSES = List.of("PENDING", "RUNNING", "CANCEL_REQUESTED");

    private final ChatAttemptRepository attempts;
    private final ChatRunRepository runs;
    private final ChatRuntimePersistenceService persistence;
    private final ChatAgentOrchestrator orchestrator;

    public ChatRuntimeRecoveryService(ChatAttemptRepository attempts, ChatRunRepository runs,
            ChatRuntimePersistenceService persistence) {
        this(attempts, runs, persistence, null);
    }

    @Autowired
    public ChatRuntimeRecoveryService(ChatAttemptRepository attempts, ChatRunRepository runs,
            ChatRuntimePersistenceService persistence, ChatAgentOrchestrator orchestrator) {
        this.attempts = attempts; this.runs = runs; this.persistence = persistence;
        this.orchestrator = orchestrator;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void recoverAfterRestart() {
        reconcileCandidates();
    }

    @Scheduled(fixedDelay = 5000L)
    public void reconcileExpiredAttempts() {
        reconcileCandidates();
    }

    private void reconcileCandidates() {
        Instant now = Instant.now();
        List<ChatAttemptEntity> candidates = attempts.findExpiredForeignAttempts(
                ACTIVE_STATUSES, now, persistence.workerInstanceId(), PageRequest.of(0, 100));
        for (ChatAttemptEntity attempt : candidates) {
            try {
                runs.findById(attempt.getRunId()).ifPresent(run -> persistence.recoverAfterRestart(
                        attempt.getUserId(), run.getConversationId(), run.getId(), attempt.getId()));
            } catch (RuntimeException exception) {
                log.warn("Failed to reconcile expired Chat attempt {} for run {}", attempt.getId(), attempt.getRunId(), exception);
            }
        }
        if (orchestrator == null) {
            return;
        }
        List<ChatAttemptEntity> localOrphans = attempts.findExpiredLocalAttempts(
                ACTIVE_STATUSES, now, persistence.workerInstanceId(), PageRequest.of(0, 100));
        for (ChatAttemptEntity attempt : localOrphans) {
            if (orchestrator.isAttemptActive(attempt.getId())) {
                continue;
            }
            try {
                runs.findById(attempt.getRunId()).ifPresent(run -> persistence.recoverExpiredOrphanedLocalAttempt(
                        attempt.getUserId(), run.getConversationId(), run.getId(), attempt.getId()));
            } catch (RuntimeException exception) {
                log.warn("Failed to reconcile expired local orphaned Chat attempt {} for run {}",
                        attempt.getId(), attempt.getRunId(), exception);
            }
        }
    }
}
