package com.auralis.app.shared.domain;

import java.util.ArrayList;
import java.util.List;

/**
 * Buffers sync change-log recording inside delete cascades so all domain/relation
 * entity locks complete before locking sync_cursor_high_water as the DAG sink.
 */
public final class ResourceChangeDeferral {

    private static final ThreadLocal<List<Runnable>> BUFFER = new ThreadLocal<>();

    private ResourceChangeDeferral() {
    }

    public static void defer(Runnable action) {
        if (BUFFER.get() != null) {
            action.run();
            return;
        }
        List<Runnable> pending = new ArrayList<>();
        BUFFER.set(pending);
        try {
            action.run();
        } finally {
            BUFFER.remove();
        }
        for (Runnable recordWrite : pending) {
            recordWrite.run();
        }
    }

    public static void runOrDefer(Runnable changeRecordAction) {
        List<Runnable> pending = BUFFER.get();
        if (pending != null) {
            pending.add(changeRecordAction);
            return;
        }
        changeRecordAction.run();
    }
}
