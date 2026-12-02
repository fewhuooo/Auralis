package com.auralis.app.identity;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.AtomicBoolean;

/** Per-identifier sliding-window failure limiter to mitigate brute-force login attempts. */
@Component
class AuthLoginRateLimiter {

    static final int MAX_TRACKED_KEYS = 10_000;
    private static final int TRIM_SCAN_LIMIT = 64;

    private final Clock clock;
    private final int maxFailures;
    private final Duration window;
    private final ConcurrentHashMap<String, Deque<Instant>> failuresByKey = new ConcurrentHashMap<>();
    private final ConcurrentLinkedQueue<String> trackedKeysFifo = new ConcurrentLinkedQueue<>();
    private final AtomicBoolean trimming = new AtomicBoolean(false);

    AuthLoginRateLimiter(
            Clock clock,
            @Value("${auralis.identity.login-max-failures:10}") int maxFailures,
            @Value("${auralis.identity.login-window-seconds:300}") long windowSeconds) {
        this.clock = clock;
        this.maxFailures = maxFailures;
        this.window = Duration.ofSeconds(Math.max(1L, windowSeconds));
    }

    void checkAllowed(String identifier) {
        if (maxFailures <= 0) {
            return;
        }
        Instant cutoff = clock.instant().minus(window);
        boolean[] limited = new boolean[1];
        failuresByKey.computeIfPresent(identifier, (ignored, bucket) -> {
            pruneOld(bucket, cutoff);
            if (bucket.isEmpty()) {
                return null;
            }
            if (bucket.size() >= maxFailures) {
                limited[0] = true;
            }
            return bucket;
        });
        if (limited[0]) {
            throw new IdentityException("RATE_LIMITED", "Too many failed login attempts; retry later");
        }
    }

    void recordFailure(String identifier) {
        if (maxFailures <= 0) {
            return;
        }
        Instant now = clock.instant();
        Instant cutoff = now.minus(window);
        boolean[] insertedNewKey = new boolean[1];
        failuresByKey.compute(identifier, (ignored, existing) -> {
            Deque<Instant> bucket = existing;
            if (bucket == null) {
                bucket = new ArrayDeque<>();
                insertedNewKey[0] = true;
            } else {
                pruneOld(bucket, cutoff);
            }
            while (bucket.size() >= maxFailures) {
                bucket.removeFirst();
            }
            bucket.addLast(now);
            return bucket;
        });
        if (insertedNewKey[0]) {
            trackedKeysFifo.offer(identifier);
            trimIfOverCapacity(cutoff);
        }
    }

    void clear(String identifier) {
        if (identifier != null && !identifier.isBlank()) {
            failuresByKey.remove(identifier);
        }
    }

    private void trimIfOverCapacity(Instant cutoff) {
        if (failuresByKey.size() <= MAX_TRACKED_KEYS || !trimming.compareAndSet(false, true)) {
            return;
        }
        try {
            int probes = 0;
            while (failuresByKey.size() > MAX_TRACKED_KEYS && probes < TRIM_SCAN_LIMIT) {
                String candidate = trackedKeysFifo.poll();
                if (candidate == null) {
                    break;
                }
                probes++;
                boolean allowRequeue = probes < TRIM_SCAN_LIMIT;
                boolean[] requeueLocked = new boolean[1];
                failuresByKey.computeIfPresent(candidate, (ignored, bucket) -> {
                    pruneOld(bucket, cutoff);
                    if (bucket.isEmpty()) {
                        return null;
                    }
                    // Prefer evicting low-count spam entries before an actively locked key.
                    if (bucket.size() >= maxFailures && allowRequeue) {
                        requeueLocked[0] = true;
                        return bucket;
                    }
                    return null;
                });
                if (requeueLocked[0]) {
                    trackedKeysFifo.offer(candidate);
                }
            }
        } finally {
            trimming.set(false);
        }
    }

    private static void pruneOld(Deque<Instant> bucket, Instant cutoff) {
        while (!bucket.isEmpty() && bucket.peekFirst().isBefore(cutoff)) {
            bucket.removeFirst();
        }
    }
}
