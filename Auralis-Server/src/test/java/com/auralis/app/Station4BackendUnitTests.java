package com.auralis.app;

import com.auralis.app.identity.IdentityService;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.note.NoteService;
import com.auralis.app.relation.RelationNodeType;
import com.auralis.app.relation.RelationService;
import com.auralis.app.relation.internal.persistence.RelationRepository;
import com.auralis.app.shared.domain.CoreResourceInsert;
import com.auralis.app.shared.domain.ResourceDeletedEvent;
import com.auralis.app.shared.domain.ResourceType;
import com.auralis.app.source.SourceService;
import com.auralis.app.subject.SubjectLockCoordinator;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.sync.ChangeLogService;
import com.auralis.app.sync.MutationDecision;
import com.auralis.app.sync.SyncDtos;
import com.auralis.app.sync.SyncMutation;
import com.auralis.app.sync.SyncMutationProcessor;
import com.auralis.app.sync.SyncMutationType;
import com.auralis.app.sync.SyncResourceType;
import com.auralis.app.sync.SyncService;
import com.auralis.app.task.TaskService;
import org.hibernate.exception.ConstraintViolationException;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import tools.jackson.databind.node.JsonNodeFactory;

import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class Station4BackendUnitTests {

    @Test
    void relationDeletionQueriesOnlyEndpointMatchedRelations() {
        RelationRepository repository = mock(RelationRepository.class);
        RelationService service = new RelationService(
                repository,
                mock(CoreResourceInsert.class),
                mock(IdentityService.class),
                mock(SubjectLockCoordinator.class),
                mock(SourceService.class),
                mock(KnowledgeBlockService.class),
                mock(TaskService.class),
                mock(ApplicationEventPublisher.class));
        UUID userId = UUID.randomUUID();
        UUID subjectId = UUID.randomUUID();
        when(repository.findAllActiveForEndpointForUpdateOrderByIdAsc(userId, RelationNodeType.SUBJECT, subjectId))
                .thenReturn(List.of());

        service.onResourceDeleted(new ResourceDeletedEvent(userId, ResourceType.SUBJECT, subjectId));

        verify(repository).findAllActiveForEndpointForUpdateOrderByIdAsc(userId, RelationNodeType.SUBJECT, subjectId);
        verifyNoMoreInteractions(repository);
    }

    @Test
    void syncPushRecordsRejectionOnDataIntegrityViolationWithoutAbortingBatch() {
        IdentityService identityService = mock(IdentityService.class);
        SyncMutationProcessor processor = mock(SyncMutationProcessor.class);
        SyncService syncService = new SyncService(
                identityService,
                mock(ChangeLogService.class),
                processor,
                mock(SubjectService.class),
                mock(SourceService.class),
                mock(KnowledgeBlockService.class),
                mock(NoteService.class),
                mock(TaskService.class),
                mock(RelationService.class));

        UUID userId = UUID.randomUUID();
        UUID deviceId = UUID.randomUUID();
        UUID firstSubjectId = UUID.randomUUID();
        UUID secondSubjectId = UUID.randomUUID();
        var payload = JsonNodeFactory.instance.objectNode().put("name", "Physics");
        SyncMutation failingMutation = new SyncMutation("mut-fail", SyncResourceType.SUBJECT,
                firstSubjectId, SyncMutationType.CREATE, 0, payload);
        SyncMutation okMutation = new SyncMutation("mut-ok", SyncResourceType.SUBJECT,
                secondSubjectId, SyncMutationType.CREATE, 0, payload);

        SyncDtos.MutationResponse rejectedResponse = new SyncDtos.MutationResponse(
                "mut-fail", MutationDecision.REJECTED, SyncResourceType.SUBJECT,
                firstSubjectId, SyncMutationType.CREATE, null, null, "MUTATION_REJECTED", Instant.EPOCH);
        SyncDtos.MutationResponse appliedResponse = new SyncDtos.MutationResponse(
                "mut-ok", MutationDecision.APPLIED, SyncResourceType.SUBJECT,
                secondSubjectId, SyncMutationType.CREATE, "1", null, null, Instant.EPOCH);

        when(processor.process(userId, deviceId, failingMutation))
                .thenThrow(new DataIntegrityViolationException("duplicate unique name"));
        when(processor.recordRejection(userId, deviceId, failingMutation, "MUTATION_REJECTED", null))
                .thenReturn(rejectedResponse);
        when(processor.process(userId, deviceId, okMutation)).thenReturn(appliedResponse);

        List<SyncDtos.MutationResponse> results = syncService.push(
                userId, deviceId, List.of(failingMutation, okMutation));

        assertThat(results).containsExactly(rejectedResponse, appliedResponse);
    }

    @Test
    void syncPushRecordsRejectionOnHibernateConstraintViolationFromCreate() {
        IdentityService identityService = mock(IdentityService.class);
        SyncMutationProcessor processor = mock(SyncMutationProcessor.class);
        SyncService syncService = new SyncService(
                identityService,
                mock(ChangeLogService.class),
                processor,
                mock(SubjectService.class),
                mock(SourceService.class),
                mock(KnowledgeBlockService.class),
                mock(NoteService.class),
                mock(TaskService.class),
                mock(RelationService.class));

        UUID userId = UUID.randomUUID();
        UUID deviceId = UUID.randomUUID();
        UUID duplicateId = UUID.randomUUID();
        UUID okId = UUID.randomUUID();
        var payload = JsonNodeFactory.instance.objectNode().put("name", "Physics");
        SyncMutation duplicateCreate = new SyncMutation("mut-c-dup", SyncResourceType.SUBJECT,
                duplicateId, SyncMutationType.CREATE, 0, payload);
        SyncMutation okCreate = new SyncMutation("mut-c-ok", SyncResourceType.SUBJECT,
                okId, SyncMutationType.CREATE, 0, payload);

        SyncDtos.MutationResponse rejectedResponse = new SyncDtos.MutationResponse(
                "mut-c-dup", MutationDecision.REJECTED, SyncResourceType.SUBJECT,
                duplicateId, SyncMutationType.CREATE, null, null, "MUTATION_REJECTED", Instant.EPOCH);
        SyncDtos.MutationResponse appliedResponse = new SyncDtos.MutationResponse(
                "mut-c-ok", MutationDecision.APPLIED, SyncResourceType.SUBJECT,
                okId, SyncMutationType.CREATE, "1", null, null, Instant.EPOCH);

        when(processor.process(userId, deviceId, duplicateCreate))
                .thenThrow(new ConstraintViolationException(
                        "duplicate subject lower name",
                        new SQLException("duplicate key value violates unique constraint", "23505"),
                        "uq_subjects_user_active_lower_name"));
        when(processor.recordRejection(userId, deviceId, duplicateCreate, "MUTATION_REJECTED", null))
                .thenReturn(rejectedResponse);
        when(processor.process(userId, deviceId, okCreate)).thenReturn(appliedResponse);

        List<SyncDtos.MutationResponse> results = syncService.push(
                userId, deviceId, List.of(duplicateCreate, okCreate));

        assertThat(results).containsExactly(rejectedResponse, appliedResponse);
    }

    @Test
    void overviewInvocationRepositoryUsesForNoKeyUpdateOnPostgres() throws Exception {
        javax.sql.DataSource dataSource = mock(javax.sql.DataSource.class);
        java.sql.Connection connection = mock(java.sql.Connection.class);
        java.sql.DatabaseMetaData metaData = mock(java.sql.DatabaseMetaData.class);
        when(dataSource.getConnection()).thenReturn(connection);
        when(connection.getMetaData()).thenReturn(metaData);
        when(metaData.getDatabaseProductName()).thenReturn("PostgreSQL");

        org.springframework.jdbc.core.JdbcTemplate jdbc = mock(org.springframework.jdbc.core.JdbcTemplate.class);
        when(jdbc.getDataSource()).thenReturn(dataSource);

        UUID userId = UUID.randomUUID();
        UUID generationId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID budgetTaskId = UUID.randomUUID();
        UUID reservationId = UUID.randomUUID();
        var lease = new com.auralis.app.ai.OverviewGenerationCoordinator.GenerationLease(
                generationId, userId, "SUBJECT", UUID.randomUUID(), null,
                "fp", "profile", "overview-markdown-v2", budgetTaskId, ownerId, 1L, Instant.now().plusSeconds(60));

        org.mockito.ArgumentCaptor<String> sqlCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
        when(jdbc.query(
                sqlCaptor.capture(),
                org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.ResultSetExtractor<String>>any(),
                org.mockito.ArgumentMatchers.any()))
                .thenReturn("ACTIVE");
        when(jdbc.query(
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.ResultSetExtractor<String>>any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any()))
                .thenReturn("ACTIVE");
        when(jdbc.query(
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.ResultSetExtractor<String>>any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any()))
                .thenReturn("SUBJECT");
        when(jdbc.queryForObject(
                org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.eq(Integer.class),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any()))
                .thenReturn(1);

        var repository = new com.auralis.app.ai.OverviewGenerationInvocationRepository(jdbc, java.time.Clock.systemUTC());
        repository.beforeDispatch(lease, reservationId);

        assertThat(sqlCaptor.getValue())
                .isEqualTo("select status from users where id=? for no key update");
    }
}
