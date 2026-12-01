package com.auralis.app.focus;

import java.util.List;

public record FocusSessionPage(
        List<FocusSessionView> items,
        long nextSeq,
        boolean hasMore) {
    public FocusSessionPage {
        items = items == null ? List.of() : List.copyOf(items);
    }
}
