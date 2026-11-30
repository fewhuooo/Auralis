package com.auralis.app;

import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.stats.StatsService;
import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.task.TaskCommand;
import com.auralis.app.task.TaskService;
import com.auralis.app.task.TaskStatus;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class StatsServiceTests {

    @Autowired
    private StatsService statsService;

    @Autowired
    private IdentityService identityService;

    @Autowired
    private SubjectService subjectService;

    @Autowired
    private TaskService taskService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void overviewAndWeeklyQueriesAreOwnerScopedAndUseRequestedBoundaries() {
        UUID userId = UUID.randomUUID();
        var overview = statsService.overview(userId, Instant.parse("2026-08-13T00:00:00Z"));
        assertThat(overview.activeKnowledgeBlocks()).isZero();
        assertThat(overview.activeTasks()).isZero();

        var weekly = statsService.weekly(userId, LocalDate.parse("2026-08-10"), LocalDate.parse("2026-08-16"), null);
        assertThat(weekly.days()).hasSize(7);
        assertThat(weekly.days().getFirst().date()).isEqualTo(LocalDate.parse("2026-08-10"));
    }

    @Test
    void weeklyCountsTaskCompletionTimeInsteadOfLaterEdits() {
        AuthResult owner = AuthTestAccounts.register(identityService, "stats-task-" + UUID.randomUUID(), "phase-three-password",
                new DeviceCommand("stats-device-" + UUID.randomUUID(), "Test Device", DevicePlatform.WEB));
        UUID subjectId = subjectService.create(owner.user().id(), new SubjectCommand(
                "Stats Subject", null, null, "001")).id();
        UUID taskId = taskService.create(owner.user().id(), new TaskCommand(
                subjectId, "Complete me", null, TaskStatus.TODO, null, null, null, "001")).id();
        taskService.update(owner.user().id(), taskId, 0, new TaskCommand(
                subjectId, "Complete me", null, TaskStatus.DONE, null, null, null, "001"));

        Instant completedAt = jdbcTemplate.queryForObject(
                "select completed_at from tasks where id = ?", Instant.class, taskId);
        jdbcTemplate.update("update tasks set updated_at = ? where id = ?",
                completedAt.plusSeconds(10 * 24 * 60 * 60L), taskId);

        LocalDate completionDate = completedAt.atZone(java.time.ZoneOffset.UTC).toLocalDate();
        LocalDate from = completionDate.minusDays(3);
        var weekly = statsService.weekly(owner.user().id(), from, from.plusDays(6), null);

        assertThat(weekly.days().get(3).completedTaskCount()).isEqualTo(1);
    }

    @Test
    void overviewActiveTasksCountsOnlyTodoAndInProgressAndWeeklyCreatedKnowledgeExcludesDeletedBlocks() {
        AuthResult owner = AuthTestAccounts.register(identityService, "stats-scope-" + UUID.randomUUID(), "phase-three-password",
                new DeviceCommand("stats-device-" + UUID.randomUUID(), "Test Device", DevicePlatform.WEB));
        UUID subjectId = subjectService.create(owner.user().id(), new SubjectCommand(
                "Scoped Stats Subject", null, null, "001")).id();

        taskService.create(owner.user().id(), new TaskCommand(
                subjectId, "Todo task", null, TaskStatus.TODO, null, null, null, "001"));
        taskService.create(owner.user().id(), new TaskCommand(
                subjectId, "In progress task", null, TaskStatus.IN_PROGRESS, null, null, null, "001"));
        taskService.create(owner.user().id(), new TaskCommand(
                subjectId, "Done task", null, TaskStatus.DONE, null, null, null, "001"));
        taskService.create(owner.user().id(), new TaskCommand(
                subjectId, "Cancelled task", null, TaskStatus.CANCELLED, null, null, null, "001"));
        UUID deletedTodoId = taskService.create(owner.user().id(), new TaskCommand(
                subjectId, "Deleted todo", null, TaskStatus.TODO, null, null, null, "001")).id();
        jdbcTemplate.update("update tasks set deleted_at = ? where id = ?",
                Timestamp.from(Instant.parse("2026-08-12T10:00:00Z")), deletedTodoId);

        Instant blockCreatedAt = Instant.parse("2026-08-12T08:00:00Z");
        jdbcTemplate.update(
                "insert into knowledge_blocks(id, user_id, subject_id, title, content, version, created_at, updated_at, deleted_at) "
                        + "values (?, ?, ?, 'Active KB', 'body', 0, ?, ?, null)",
                UUID.randomUUID(), owner.user().id(), subjectId,
                Timestamp.from(blockCreatedAt), Timestamp.from(blockCreatedAt));
        jdbcTemplate.update(
                "insert into knowledge_blocks(id, user_id, subject_id, title, content, version, created_at, updated_at, deleted_at) "
                        + "values (?, ?, ?, 'Deleted KB', 'body', 0, ?, ?, ?)",
                UUID.randomUUID(), owner.user().id(), subjectId,
                Timestamp.from(blockCreatedAt), Timestamp.from(blockCreatedAt), Timestamp.from(blockCreatedAt));

        var overview = statsService.overview(owner.user().id(), Instant.parse("2026-08-13T00:00:00Z"));
        assertThat(overview.activeTasks()).isEqualTo(2);
        assertThat(overview.activeKnowledgeBlocks()).isEqualTo(1);

        var weekly = statsService.weekly(owner.user().id(), LocalDate.parse("2026-08-10"), LocalDate.parse("2026-08-16"), "UTC");
        assertThat(weekly.days().get(2).createdKnowledgeCount()).isEqualTo(1);
    }
}
