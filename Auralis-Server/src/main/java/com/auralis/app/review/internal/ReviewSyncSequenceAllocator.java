package com.auralis.app.review.internal;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * Allocates strictly monotonic per-owner review state sync sequence numbers.
 *
 * <p>Callers must acquire locks in global DAG order before invoking {@link #nextSeq(UUID)}:
 * subjects (UUID asc) -> knowledge_blocks -> review_states -> review_sync_high_water -> sync_cursor_high_water.</p>
 */
@Component
public class ReviewSyncSequenceAllocator {

    private final JdbcTemplate jdbcTemplate;
    private final boolean postgres;

    public ReviewSyncSequenceAllocator(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
        this.postgres = isPostgres(jdbcTemplate);
    }

    public long nextSeq(UUID userId) {
        if (postgres) {
            jdbcTemplate.update("""
                    insert into review_sync_high_water(user_id, seq) values (?, 0)
                    on conflict (user_id) do nothing
                    """, userId);
        } else {
            try {
                jdbcTemplate.update(
                        "insert into review_sync_high_water(user_id, seq) values (?, 0)", userId);
            } catch (DuplicateKeyException ignored) {
                // Concurrent H2 transaction inserted the owner row; row lock below is authoritative.
            }
        }
        Long current = jdbcTemplate.queryForObject(
                "select seq from review_sync_high_water where user_id = ? for update",
                Long.class, userId);
        long next = (current == null ? 0L : current) + 1L;
        jdbcTemplate.update("update review_sync_high_water set seq = ? where user_id = ?", next, userId);
        return next;
    }

    private boolean isPostgres(JdbcTemplate template) {
        try (var connection = template.getDataSource().getConnection()) {
            return connection.getMetaData().getDatabaseProductName().toLowerCase().contains("postgres");
        } catch (Exception exception) {
            throw new IllegalStateException("Database product could not be determined", exception);
        }
    }
}
