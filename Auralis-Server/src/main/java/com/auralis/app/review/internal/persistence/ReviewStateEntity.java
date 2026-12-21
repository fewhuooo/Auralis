package com.auralis.app.review.internal.persistence;

import com.auralis.app.review.ReviewCardState;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "review_states")
public class ReviewStateEntity {
    @Id
    private UUID id;
    @Column(nullable = false)
    private UUID userId;
    @Column(nullable = false)
    private UUID knowledgeBlockId;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private ReviewCardState state;
    @Column(nullable = false)
    private double difficulty;
    @Column(nullable = false)
    private double stability;
    private Instant dueAt;
    private Instant lastReviewedAt;
    @Column(nullable = false)
    private int reps;
    @Column(nullable = false)
    private int lapses;
    private UUID lastEventId;
    @Column(nullable = false, length = 64)
    private String contentHash;
    @Column(name = "sync_seq", nullable = false)
    private long syncSeq;
    @Version
    private long version;
    @Column(nullable = false)
    private Instant createdAt;
    @Column(nullable = false)
    private Instant updatedAt;

    protected ReviewStateEntity() {
    }

    public ReviewStateEntity(
            UUID id,
            UUID userId,
            UUID knowledgeBlockId,
            ReviewCardState state,
            double difficulty,
            double stability,
            Instant dueAt,
            Instant lastReviewedAt,
            int reps,
            int lapses,
            UUID lastEventId,
            String contentHash,
            long syncSeq,
            Instant now) {
        this.id = id;
        this.userId = userId;
        this.knowledgeBlockId = knowledgeBlockId;
        this.state = state;
        this.difficulty = difficulty;
        this.stability = stability;
        this.dueAt = dueAt;
        this.lastReviewedAt = lastReviewedAt;
        this.reps = reps;
        this.lapses = lapses;
        this.lastEventId = lastEventId;
        this.contentHash = contentHash;
        this.syncSeq = syncSeq;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public void apply(
            ReviewCardState state,
            double difficulty,
            double stability,
            Instant dueAt,
            Instant lastReviewedAt,
            int reps,
            int lapses,
            UUID lastEventId,
            String contentHash,
            long syncSeq,
            Instant now) {
        this.state = state;
        this.difficulty = difficulty;
        this.stability = stability;
        this.dueAt = dueAt;
        this.lastReviewedAt = lastReviewedAt;
        this.reps = reps;
        this.lapses = lapses;
        this.lastEventId = lastEventId;
        this.contentHash = contentHash;
        this.syncSeq = syncSeq;
        this.updatedAt = now;
    }

    public void resetForContent(String newContentHash, long syncSeq, Instant now) {
        apply(ReviewCardState.NEW, 5.0, 0.0, null, null, 0, 0, null, newContentHash, syncSeq, now);
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getKnowledgeBlockId() { return knowledgeBlockId; }
    public ReviewCardState getState() { return state; }
    public double getDifficulty() { return difficulty; }
    public double getStability() { return stability; }
    public Instant getDueAt() { return dueAt; }
    public Instant getLastReviewedAt() { return lastReviewedAt; }
    public int getReps() { return reps; }
    public int getLapses() { return lapses; }
    public UUID getLastEventId() { return lastEventId; }
    public String getContentHash() { return contentHash; }
    public long getSyncSeq() { return syncSeq; }
    public long getVersion() { return version; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
