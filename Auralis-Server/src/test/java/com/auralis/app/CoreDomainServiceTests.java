package com.auralis.app;

import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.identity.internal.persistence.DeviceRepository;
import com.auralis.app.identity.internal.persistence.RefreshSessionRepository;
import com.auralis.app.identity.internal.persistence.UserRepository;
import com.auralis.app.knowledge.KnowledgeBlockCommand;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.relation.RelationCommand;
import com.auralis.app.relation.RelationNodeType;
import com.auralis.app.relation.RelationService;
import com.auralis.app.relation.RelationType;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectLockCoordinator;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.subject.SubjectView;
import com.auralis.app.subject.internal.persistence.SubjectRepository;
import com.auralis.app.task.TaskService;
import com.auralis.app.task.TaskCommand;
import com.auralis.app.task.TaskStatus;
import com.auralis.app.task.internal.persistence.TaskRepository;
import com.auralis.app.knowledge.internal.persistence.KnowledgeBlockRepository;
import com.auralis.app.relation.internal.persistence.RelationRepository;
import com.auralis.app.source.internal.persistence.AssetRepository;
import com.auralis.app.source.internal.persistence.SourceRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class CoreDomainServiceTests {

    @MockitoSpyBean
    private IdentityService identityService;

    @MockitoSpyBean
    private SubjectLockCoordinator subjectLockCoordinator;

    @Autowired
    private SubjectService subjectService;

    @Autowired
    private KnowledgeBlockService knowledgeBlockService;

    @Autowired
    private TaskService taskService;

    @Autowired
    private RelationService relationService;

    @Autowired
    private RefreshSessionRepository refreshSessionRepository;

    @Autowired
    private DeviceRepository deviceRepository;

    @Autowired
    private KnowledgeBlockRepository knowledgeBlockRepository;

    @Autowired
    private RelationRepository relationRepository;

    @Autowired
    private SourceRepository sourceRepository;

    @Autowired
    private AssetRepository assetRepository;

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private SubjectRepository subjectRepository;

    @Autowired
    private UserRepository userRepository;

    @BeforeEach
    void cleanData() {
        relationRepository.deleteAll();
        knowledgeBlockRepository.deleteAll();
        sourceRepository.deleteAll();
        assetRepository.deleteAll();
        taskRepository.deleteAll();
        subjectRepository.deleteAll();
        refreshSessionRepository.deleteAll();
        deviceRepository.deleteAll();
        userRepository.deleteAll();
    }

    @Test
    void registrationStartsWithNoSubjects() {
        var result = register("default");

        assertThat(subjectService.list(result.user().id())).isEmpty();
    }

    @Test
    void updateRequiresTheExactVersionAndDeleteRestoreAdvancesIt() {
        var result = register("version");
        SubjectView created = subjectService.create(result.user().id(), new SubjectCommand(
                "Physics", null, null, "001"));

        SubjectView updated = subjectService.update(result.user().id(), created.id(), created.version(),
                new SubjectCommand("Physics 2", null, null, "001"));
        assertThat(updated.version()).isEqualTo(created.version() + 1);
        assertThatThrownBy(() -> subjectService.update(result.user().id(), created.id(), created.version(),
                new SubjectCommand("Physics 3", null, null, "002")))
                .isInstanceOf(DomainException.class)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("RESOURCE_VERSION_CONFLICT");

        subjectService.delete(result.user().id(), created.id(), updated.version());
        assertThat(subjectService.list(result.user().id())).extracting(SubjectView::id).doesNotContain(created.id());

        SubjectView restored = subjectService.restore(result.user().id(), created.id(), updated.version() + 1);
        assertThat(restored.version()).isEqualTo(updated.version() + 2);
    }

    @Test
    void childResourcesCannotReferenceAnotherUsersSubject() {
        var owner = register("owner");
        var other = register("other");
        SubjectView otherSubject = subjectService.create(other.user().id(), new SubjectCommand(
                "Other Subject", null, null, "001"));

        assertThatThrownBy(() -> knowledgeBlockService.create(owner.user().id(), new KnowledgeBlockCommand(
                otherSubject.id(), null, "Block", "Content", null)))
                .isInstanceOf(DomainException.class)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("RESOURCE_NOT_FOUND");
    }

    @Test
    void tasksSupportOverlappingSchedulesDeadlinesOptionalSubjectAndLocation() {
        var owner = register("schedule-flexible");
        var other = register("schedule-flexible-other");
        SubjectView firstSubject = subjectService.create(owner.user().id(), new SubjectCommand(
                "Schedule A", null, null, "001"));
        SubjectView secondSubject = subjectService.create(owner.user().id(), new SubjectCommand(
                "Schedule B", null, null, "002"));
        SubjectView otherSubject = subjectService.create(other.user().id(), new SubjectCommand(
                "Foreign Subject", null, null, "001"));
        Instant start = Instant.parse("2026-09-25T08:00:00Z");

        var first = taskService.create(owner.user().id(), scheduledTask(firstSubject.id(), "First", start, 60));
        var overlappingSameAndCrossSubject = taskService.create(owner.user().id(), new TaskCommand(
                secondSubject.id(), "Overlap", null, TaskStatus.TODO,
                start.plusSeconds(15 * 60), start.plusSeconds(30 * 60), 45, "  Room 402  ", "002"));

        assertThat(first.scheduledAt()).isEqualTo(start);
        assertThat(overlappingSameAndCrossSubject.scheduledAt()).isEqualTo(start.plusSeconds(15 * 60));
        assertThat(overlappingSameAndCrossSubject.location()).isEqualTo("Room 402");

        var standalone = taskService.create(owner.user().id(), new TaskCommand(
                null, "Standalone", "Optional subject task", TaskStatus.TODO,
                start.plusSeconds(15 * 60), start.plusSeconds(20 * 60), 30, "Library", "003"));
        assertThat(standalone.subjectId()).isNull();
        assertThat(standalone.location()).isEqualTo("Library");

        var cleared = taskService.update(owner.user().id(), overlappingSameAndCrossSubject.id(),
                overlappingSameAndCrossSubject.version(),
                new TaskCommand(null, "Detached overlap", null, TaskStatus.TODO,
                        start.plusSeconds(15 * 60), null, 60, "   ", "002"));
        assertThat(cleared.subjectId()).isNull();
        assertThat(cleared.location()).isNull();
        assertThat(cleared.durationMinutes()).isEqualTo(60);

        taskService.delete(owner.user().id(), cleared.id(), cleared.version());
        var restored = taskService.restore(owner.user().id(), cleared.id(), cleared.version() + 1);
        assertThat(restored.deletedAt()).isNull();
        assertThat(restored.scheduledAt()).isEqualTo(start.plusSeconds(15 * 60));

        assertThatThrownBy(() -> taskService.create(owner.user().id(), new TaskCommand(
                otherSubject.id(), "Foreign", null, TaskStatus.TODO, null, null, 30, null, "004")))
                .isInstanceOf(DomainException.class)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("RESOURCE_NOT_FOUND");

        assertThatThrownBy(() -> taskService.create(owner.user().id(), new TaskCommand(
                null, "Too long location", null, TaskStatus.TODO, null, null, 30, "a".repeat(201), "005")))
                .isInstanceOf(DomainException.class)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("VALIDATION_FAILED");
    }

    private TaskCommand scheduledTask(UUID subjectId, String title, Instant scheduledAt, Integer durationMinutes) {
        return new TaskCommand(subjectId, title, null, TaskStatus.TODO, scheduledAt, null, durationMinutes, title);
    }

    @Test
    void activeSubjectNamesAreUniqueWithinAUser() {
        var result = register("unique");
        subjectService.create(result.user().id(), new SubjectCommand("Physics", null, null, "001"));

        assertThatThrownBy(() -> subjectService.create(result.user().id(),
                new SubjectCommand(" physics ", null, null, "002")))
                .isInstanceOf(DomainException.class)
                .extracting(error -> ((DomainException) error).code())
                .isEqualTo("MUTATION_REJECTED");
    }

    @Test
    void subjectlessTaskAndRelationMutationsLockUserBeforeSubjectsAndSkipForSubjectOwned() {
        var owner = register("subjectless-lock");
        UUID userId = owner.user().id();
        SubjectView subjectA = subjectService.create(userId, new SubjectCommand("Subject A", null, null, "001"));
        SubjectView subjectB = subjectService.create(userId, new SubjectCommand("Subject B", null, null, "002"));
        Instant start = Instant.parse("2026-09-25T10:00:00Z");

        clearInvocations(identityService, subjectLockCoordinator);
        var ownedTask = taskService.create(userId, scheduledTask(subjectA.id(), "Owned Task", start, 60));
        verify(identityService, never()).lockUserForScheduling(userId);
        verify(subjectLockCoordinator).lockSubjects(userId, List.of(subjectA.id()));

        clearInvocations(identityService, subjectLockCoordinator);
        var ownedRelation = relationService.create(userId, new RelationCommand(
                RelationNodeType.TASK, ownedTask.id(), RelationNodeType.SUBJECT, subjectB.id(),
                RelationType.REFERENCES, "owned"));
        verify(identityService, never()).lockUserForScheduling(userId);
        verify(subjectLockCoordinator).lockSubjects(
                eq(userId),
                argThat(ids -> ids != null && ids.size() == 2 && ids.containsAll(List.of(subjectA.id(), subjectB.id()))));

        clearInvocations(identityService, subjectLockCoordinator);
        var standalone = taskService.create(userId, new TaskCommand(
                null, "Standalone Task", null, TaskStatus.TODO, start, null, 30, "Cafe", "003"));
        verify(identityService).lockUserForScheduling(userId);
        verify(subjectLockCoordinator, never()).lockSubjects(eq(userId), anyCollection());

        clearInvocations(identityService, subjectLockCoordinator);
        var mixedRelation = relationService.create(userId, new RelationCommand(
                RelationNodeType.TASK, standalone.id(), RelationNodeType.SUBJECT, subjectA.id(),
                RelationType.DEPENDS_ON, "mixed"));
        InOrder createOrder = inOrder(identityService, subjectLockCoordinator);
        createOrder.verify(identityService).lockUserForScheduling(userId);
        createOrder.verify(subjectLockCoordinator).lockSubjects(userId, List.of(subjectA.id()));

        clearInvocations(identityService, subjectLockCoordinator);
        var updatedRelation = relationService.update(userId, mixedRelation.id(), mixedRelation.version(),
                new RelationCommand(RelationNodeType.SUBJECT, subjectB.id(), RelationNodeType.TASK, standalone.id(),
                        RelationType.RELATED_TO, "swapped"));
        InOrder updateOrder = inOrder(identityService, subjectLockCoordinator);
        updateOrder.verify(identityService).lockUserForScheduling(userId);
        updateOrder.verify(subjectLockCoordinator).lockSubjects(
                eq(userId),
                argThat(ids -> ids != null && ids.size() == 2 && ids.containsAll(List.of(subjectA.id(), subjectB.id()))));

        clearInvocations(identityService, subjectLockCoordinator);
        taskService.delete(userId, standalone.id(), standalone.version());
        verify(identityService).lockUserForScheduling(userId);
        assertThat(relationService.list(userId, null, 20).items())
                .extracting(item -> item.id())
                .containsExactly(ownedRelation.id());

        clearInvocations(identityService, subjectLockCoordinator);
        taskService.restore(userId, standalone.id(), standalone.version() + 1);
        verify(identityService).lockUserForScheduling(userId);
    }

    private com.auralis.app.identity.AuthResult register(String suffix) {
        return AuthTestAccounts.register(identityService, suffix + "@example.com", "correct horse battery staple",
                new DeviceCommand("device-" + suffix, "Test", DevicePlatform.WEB));
    }
}
