package com.auralis.app.review.internal.persistence;

import com.auralis.app.review.ReviewAction;
import com.auralis.app.review.ReviewRating;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@Entity
@Table(name = "review_events")
public class ReviewEventEntity {
    @Id
    private UUID id;
    @Column(nullable = false)
    private UUID userId;
    @Column(nullable = false)
    private UUID knowledgeBlockId;
    @Column(nullable = false)
    private UUID clientEventId;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private ReviewAction action;
    @Enumerated(EnumType.STRING)
    @Column(length = 16)
    private ReviewRating rating;
    @Column(nullable = false)
    private Instant reviewedAt;
    private LocalDate clientLocalDate;
    @Column(nullable = false)
    private double elapsedDays;
    @Column(nullable = false)
    private int scheduledDays;
    @Column(nullable = false)
    private int durationSeconds;
    @Column(nullable = false, length = 64)
    private String contentHash;
    @Column(columnDefinition = "TEXT")
    private String beforeStateJson;
    @Column(nullable = false, columnDefinition = "TEXT")
    private String afterStateJson;
    @Column(nullable = false, columnDefinition = "TEXT")
    private String responsePayload;
    private Instant undoneAt;
    private UUID undoClientEventId;
    @Column(name = "sync_seq", nullable = false)
    private long syncSeq;
    @Column(nullable = false)
    private Instant createdAt;

    protected ReviewEventEntity() {
    }

    public ReviewEventEntity(
            UUID id,
            UUID userId,
            UUID knowledgeBlockId,
            UUID clientEventId,
            ReviewAction action,
            ReviewRating rating,
            Instant reviewedAt,
            LocalDate clientLocalDate,
            double elapsedDays,
            int scheduledDays,
            int durationSeconds,
            String contentHash,
            String beforeStateJson,
            String afterStateJson,
            String responsePayload,
            long syncSeq,
            Instant createdAt) {
        this.id = id;
        this.userId = userId;
        this.knowledgeBlockId = knowledgeBlockId;
        this.clientEventId = clientEventId;
        this.action = action;
        this.rating = rating;
        this.reviewedAt = reviewedAt;
        this.clientLocalDate = clientLocalDate;
        this.elapsedDays = elapsedDays;
        this.scheduledDays = scheduledDays;
        this.durationSeconds = durationSeconds;
        this.contentHash = contentHash;
        this.beforeStateJson = beforeStateJson;
        this.afterStateJson = afterStateJson;
        this.responsePayload = responsePayload;
        this.syncSeq = syncSeq;
        this.createdAt = createdAt;
    }

    public void setResponsePayload(String responsePayload) {
        this.responsePayload = responsePayload;
    }

    public void markUndone(Instant undoneAt, UUID undoClientEventId, long syncSeq) {
        this.undoneAt = undoneAt;
        this.undoClientEventId = undoClientEventId;
        this.syncSeq = syncSeq;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getKnowledgeBlockId() { return knowledgeBlockId; }
    public UUID getClientEventId() { return clientEventId; }
    public ReviewAction getAction() { return action; }
    public ReviewRating getRating() { return rating; }
    public Instant getReviewedAt() { return reviewedAt; }
    public LocalDate getClientLocalDate() { return clientLocalDate; }
    public double getElapsedDays() { return elapsedDays; }
    public int getScheduledDays() { return scheduledDays; }
    public int getDurationSeconds() { return durationSeconds; }
    public String getContentHash() { return contentHash; }
    public String getBeforeStateJson() { return beforeStateJson; }
    public String getAfterStateJson() { return afterStateJson; }
    public String getResponsePayload() { return responsePayload; }
    public Instant getUndoneAt() { return undoneAt; }
    public UUID getUndoClientEventId() { return undoClientEventId; }
    public long getSyncSeq() { return syncSeq; }
    public Instant getCreatedAt() { return createdAt; }
}
