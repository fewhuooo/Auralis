package com.auralis.app.review.internal.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

@Entity
@Table(name = "review_subject_settings")
public class ReviewSubjectSettingEntity {
    @Id
    private UUID subjectId;
    @Column(nullable = false)
    private UUID userId;
    private LocalDate courseEndDate;
    @Column(nullable = false)
    private boolean concluded;
    private Instant concludedAt;
    @Column(name = "sync_seq", nullable = false)
    private long syncSeq;
    @Version
    private long version;
    @Column(nullable = false)
    private Instant createdAt;
    @Column(nullable = false)
    private Instant updatedAt;

    protected ReviewSubjectSettingEntity() {
    }

    public ReviewSubjectSettingEntity(
            UUID subjectId,
            UUID userId,
            LocalDate courseEndDate,
            boolean concluded,
            Instant concludedAt,
            long syncSeq,
            Instant now) {
        this.subjectId = subjectId;
        this.userId = userId;
        this.courseEndDate = courseEndDate;
        this.concluded = concluded;
        this.concludedAt = concludedAt;
        this.syncSeq = syncSeq;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public void update(LocalDate courseEndDate, boolean concluded, Instant concludedAt, long syncSeq, Instant now) {
        this.courseEndDate = courseEndDate;
        this.concluded = concluded;
        this.concludedAt = concludedAt;
        this.syncSeq = syncSeq;
        this.updatedAt = now;
    }

    public UUID getSubjectId() { return subjectId; }
    public UUID getUserId() { return userId; }
    public LocalDate getCourseEndDate() { return courseEndDate; }
    public boolean isConcluded() { return concluded; }
    public Instant getConcludedAt() { return concludedAt; }
    public long getSyncSeq() { return syncSeq; }
    public long getVersion() { return version; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
