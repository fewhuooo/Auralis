package db.migration;

import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;

import java.sql.Statement;

/**
 * Drops the unused {@code subjects.is_default} column/index and adds the PostgreSQL
 * partial unique index for active subject names per user.
 */
public class V51__subject_unique_name_and_drop_is_default extends BaseJavaMigration {

    @Override
    public void migrate(Context context) throws Exception {
        String product = context.getConnection().getMetaData().getDatabaseProductName();
        try (Statement statement = context.getConnection().createStatement()) {
            statement.execute("DROP INDEX IF EXISTS ix_subjects_user_default");
            statement.execute("ALTER TABLE subjects DROP COLUMN IF EXISTS is_default");
            if ("PostgreSQL".equalsIgnoreCase(product)) {
                statement.execute(
                        "CREATE UNIQUE INDEX IF NOT EXISTS uq_subjects_user_active_lower_name "
                                + "ON subjects (user_id, LOWER(name)) WHERE deleted_at IS NULL");
            }
        }
    }
}
