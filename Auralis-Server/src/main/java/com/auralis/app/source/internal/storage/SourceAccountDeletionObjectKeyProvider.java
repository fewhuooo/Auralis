package com.auralis.app.source.internal.storage;

import com.auralis.app.identity.AccountDeletionObjectKeyProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;

/** Queries source-owned storage tables for account-deletion object keys without exposing internals to identity. */
@Component
public class SourceAccountDeletionObjectKeyProvider implements AccountDeletionObjectKeyProvider {

    private final JdbcTemplate jdbcTemplate;

    public SourceAccountDeletionObjectKeyProvider(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public List<String> listObjectKeysAfter(UUID userId, String afterKey, int limit) {
        String cursor = afterKey == null ? "" : afterKey;
        int boundedLimit = Math.max(1, limit);
        return jdbcTemplate.query("""
                select object_key from (
                    select object_key from assets where user_id = ?
                    union
                    select object_key from parsed_documents where user_id = ?
                ) source_objects
                where object_key > ?
                order by object_key
                limit ?
                """,
                (resultSet, rowNum) -> resultSet.getString("object_key"),
                userId, userId, cursor, boundedLimit);
    }
}
