package com.auralis.app.identity;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Periodically prunes fully expired/revoked refresh-session rotation families. */
@Service
class IdentitySessionRetentionService {

    private static final Duration RETENTION_GRACE = Duration.ofDays(7);
    private static final int BATCH_SIZE = 200;

    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    IdentitySessionRetentionService(JdbcTemplate jdbcTemplate, Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    @Scheduled(fixedDelay = 3_600_000L)
    @Transactional
    public int purgeExpiredSessionFamilies() {
        Instant now = clock.instant();
        Instant cutoff = now.minus(RETENTION_GRACE);
        OffsetDateTime nowParam = OffsetDateTime.ofInstant(now, ZoneOffset.UTC);
        OffsetDateTime cutoffParam = OffsetDateTime.ofInstant(cutoff, ZoneOffset.UTC);

        List<UUID> expiredFamilies = jdbcTemplate.query(connection -> {
            var statement = connection.prepareStatement("""
                    SELECT rotation_family_id
                    FROM refresh_sessions
                    GROUP BY rotation_family_id
                    HAVING SUM(CASE WHEN revoked_at IS NULL AND expires_at >= ? THEN 1 ELSE 0 END) = 0
                       AND MAX(COALESCE(revoked_at, expires_at)) < ?
                    """);
            statement.setMaxRows(BATCH_SIZE);
            statement.setObject(1, nowParam);
            statement.setObject(2, cutoffParam);
            return statement;
        }, (resultSet, rowNum) -> resultSet.getObject(1, UUID.class));

        if (expiredFamilies.isEmpty()) {
            return 0;
        }
        int deleted = 0;
        for (UUID familyId : new ArrayList<>(expiredFamilies)) {
            jdbcTemplate.update(
                    "UPDATE refresh_sessions SET replaced_by_session_id = NULL WHERE rotation_family_id = ?",
                    familyId);
            deleted += jdbcTemplate.update(
                    "DELETE FROM refresh_sessions WHERE rotation_family_id = ?",
                    familyId);
        }
        return deleted;
    }
}
