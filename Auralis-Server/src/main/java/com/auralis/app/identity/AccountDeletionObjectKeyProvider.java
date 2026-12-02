package com.auralis.app.identity;

import java.util.List;
import java.util.UUID;

/** Provides object storage keys owned by a user for account-deletion cleanup without cross-module SQL in identity. */
public interface AccountDeletionObjectKeyProvider {
    List<String> listObjectKeysAfter(UUID userId, String afterKey, int limit);
}
