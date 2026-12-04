package db.migration;

import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Drops the unused {@code subjects.is_default} column/index and adds the PostgreSQL
 * partial unique index for active subject names per user after deterministic dedupe.
 */
public class V51__subject_unique_name_and_drop_is_default extends BaseJavaMigration {

    private static final int MAX_SUBJECT_NAME_LENGTH = 120;

    @Override
    public void migrate(Context context) throws Exception {
        Connection connection = context.getConnection();
        String product = connection.getMetaData().getDatabaseProductName();
        try (Statement statement = connection.createStatement()) {
            statement.execute("DROP INDEX IF EXISTS ix_subjects_user_default");
            statement.execute("ALTER TABLE subjects DROP COLUMN IF EXISTS is_default");
        }
        deduplicateActiveSubjectNames(connection);
        if ("PostgreSQL".equalsIgnoreCase(product)) {
            try (Statement statement = connection.createStatement()) {
                statement.execute(
                        "CREATE UNIQUE INDEX IF NOT EXISTS uq_subjects_user_active_lower_name "
                                + "ON subjects (user_id, LOWER(name)) WHERE deleted_at IS NULL");
            }
        }
    }

    private void deduplicateActiveSubjectNames(Connection connection) throws SQLException {
        Map<String, List<ActiveSubjectRow>> rowsByUser = new LinkedHashMap<>();
        try (Statement query = connection.createStatement();
             ResultSet rs = query.executeQuery(
                     "SELECT id, user_id, name FROM subjects "
                             + "WHERE deleted_at IS NULL "
                             + "ORDER BY user_id ASC, created_at ASC, id ASC")) {
            while (rs.next()) {
                Object idObj = rs.getObject("id");
                String userIdKey = rs.getString("user_id");
                String name = rs.getString("name");
                rowsByUser.computeIfAbsent(userIdKey, ignored -> new ArrayList<>())
                        .add(new ActiveSubjectRow(idObj, name));
            }
        }
        List<SubjectRename> renames = new ArrayList<>();
        for (List<ActiveSubjectRow> userRows : rowsByUser.values()) {
            Set<String> reservedLower = new HashSet<>();
            for (ActiveSubjectRow row : userRows) {
                reservedLower.add(row.name().toLowerCase(Locale.ROOT));
            }
            Set<String> seenLower = new HashSet<>();
            for (ActiveSubjectRow row : userRows) {
                String lower = row.name().toLowerCase(Locale.ROOT);
                if (seenLower.add(lower)) {
                    continue;
                }
                int suffix = 2;
                String candidate;
                String candidateLower;
                while (true) {
                    candidate = buildUniqueName(row.name(), suffix);
                    candidateLower = candidate.toLowerCase(Locale.ROOT);
                    if (!reservedLower.contains(candidateLower)) {
                        break;
                    }
                    suffix++;
                }
                reservedLower.add(candidateLower);
                seenLower.add(candidateLower);
                renames.add(new SubjectRename(row.id(), candidate));
            }
        }
        if (renames.isEmpty()) {
            return;
        }
        try (PreparedStatement update = connection.prepareStatement(
                "UPDATE subjects SET name = ? WHERE id = ?")) {
            for (SubjectRename rename : renames) {
                update.setString(1, rename.newName());
                if (rename.id() instanceof UUID uuid) {
                    update.setObject(2, uuid);
                } else {
                    update.setObject(2, rename.id());
                }
                update.addBatch();
            }
            update.executeBatch();
        }
    }

    private static String buildUniqueName(String rawName, int suffixNumber) {
        String suffix = " (" + suffixNumber + ")";
        int maxBaseLength = Math.max(0, MAX_SUBJECT_NAME_LENGTH - suffix.length());
        String base = rawName.length() > maxBaseLength
                ? rawName.substring(0, maxBaseLength).stripTrailing()
                : rawName;
        if (base.isEmpty() && maxBaseLength > 0 && rawName.length() > maxBaseLength) {
            base = rawName.substring(0, maxBaseLength);
        }
        return base + suffix;
    }

    private record ActiveSubjectRow(Object id, String name) {
    }

    private record SubjectRename(Object id, String newName) {
    }
}
