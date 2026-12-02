package com.auralis.app.identity;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AuthLoginRateLimiterTests {

    @Test
    void atomicBucketUpdatesNeverLoseFailuresUnderConcurrentChecksAndCapacitySpray() throws Exception {
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-02T00:00:00Z"), ZoneOffset.UTC);
        AuthLoginRateLimiter limiter = new AuthLoginRateLimiter(fixedClock, 10, 300);

        String target = "victim-account";
        for (int i = 0; i < 10; i++) {
            limiter.recordFailure(target);
        }
        assertThatThrownBy(() -> limiter.checkAllowed(target))
                .isInstanceOf(IdentityException.class)
                .extracting(error -> ((IdentityException) error).code())
                .isEqualTo("RATE_LIMITED");

        for (int i = 0; i < AuthLoginRateLimiter.MAX_TRACKED_KEYS + 500; i++) {
            limiter.recordFailure("spam-user-" + i);
        }
        assertThatThrownBy(() -> limiter.checkAllowed(target))
                .isInstanceOf(IdentityException.class)
                .extracting(error -> ((IdentityException) error).code())
                .isEqualTo("RATE_LIMITED");

        String concurrentUser = "concurrent-target";
        CountDownLatch start = new CountDownLatch(1);
        try (ExecutorService executor = Executors.newFixedThreadPool(4)) {
            List<Future<?>> futures = new ArrayList<>();
            for (int t = 0; t < 2; t++) {
                futures.add(executor.submit(() -> {
                    start.await(2, TimeUnit.SECONDS);
                    for (int i = 0; i < 5; i++) {
                        limiter.recordFailure(concurrentUser);
                    }
                    return null;
                }));
                futures.add(executor.submit(() -> {
                    start.await(2, TimeUnit.SECONDS);
                    for (int i = 0; i < 20; i++) {
                        try {
                            limiter.checkAllowed(concurrentUser);
                        } catch (IdentityException ignored) {
                        }
                    }
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> future : futures) {
                future.get(5, TimeUnit.SECONDS);
            }
        }

        assertThatThrownBy(() -> limiter.checkAllowed(concurrentUser))
                .isInstanceOf(IdentityException.class)
                .extracting(error -> ((IdentityException) error).code())
                .isEqualTo("RATE_LIMITED");
    }
}
