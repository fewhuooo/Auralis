package com.auralis.app.review.internal;

import com.auralis.app.review.ReviewCardState;
import com.auralis.app.review.ReviewRating;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;

/**
 * Pure FSRS-6 (21-weight) memory scheduler shared conceptually with {@code @auralis/local-core}.
 */
public final class Fsrs6Scheduler {

    public static final double[] W = {
            0.212, 1.2931, 2.3065, 8.2956,
            6.4133, 0.8334, 3.0194, 0.001,
            1.8722, 0.1666, 0.796, 1.4835,
            0.0614, 0.2629, 1.6483, 0.6014,
            1.8729,
            0.5425, 0.0912, 0.0658,
            0.1542
    };

    public static final double DECAY = -W[20];
    public static final double FACTOR = Math.pow(0.9, 1.0 / DECAY) - 1.0;
    public static final double DESIRED_RETENTION = 0.90;
    public static final int AGAIN_LEARNING_SECONDS = 600;
    public static final int MAX_INTERVAL_DAYS = 36500;
    public static final double MIN_STABILITY = 0.01;
    public static final double DEFAULT_DIFFICULTY = 5.0;

    private Fsrs6Scheduler() {
    }

    public record Snapshot(
            ReviewCardState state,
            double difficulty,
            double stability,
            Instant dueAt,
            Instant lastReviewedAt,
            int reps,
            int lapses) {
    }

    public record Result(
            ReviewCardState state,
            double difficulty,
            double stability,
            Instant dueAt,
            Instant lastReviewedAt,
            int reps,
            int lapses,
            double elapsedDays,
            int scheduledDays) {
    }

    public static Result schedule(
            Snapshot before,
            ReviewRating rating,
            Instant reviewedAt,
            LocalDate clientLocalDate,
            LocalDate courseEndDate) {
        int grade = rating.grade();
        boolean isInitial = before == null
                || before.state() == ReviewCardState.NEW
                || before.reps() == 0
                || before.lastReviewedAt() == null;

        double elapsedDays;
        double nextDifficulty;
        double nextStability;
        int nextReps;
        int nextLapses;

        if (isInitial) {
            elapsedDays = 0.0;
            nextDifficulty = round6(clamp(W[4] - Math.exp(W[5] * (grade - 1)) + 1.0, 1.0, 10.0));
            nextStability = round6(Math.max(MIN_STABILITY, W[grade - 1]));
            nextReps = 1;
            nextLapses = grade == 1 ? 1 : 0;
        } else {
            long elapsedMillis = Math.max(0L, Duration.between(before.lastReviewedAt(), reviewedAt).toMillis());
            elapsedDays = round6(elapsedMillis / 86_400_000.0);
            double s = Math.max(MIN_STABILITY, before.stability());
            double d = clamp(before.difficulty(), 1.0, 10.0);

            double d0Easy = clamp(W[4] - Math.exp(W[5] * 3.0) + 1.0, 1.0, 10.0);
            double deltaD = -W[6] * (grade - 3);
            double damped = d + deltaD * ((10.0 - d) / 9.0);
            nextDifficulty = round6(clamp(W[7] * d0Easy + (1.0 - W[7]) * damped, 1.0, 10.0));

            if (elapsedDays < 1.0) {
                double sInc = Math.exp(W[17] * (grade - 3 + W[18])) * Math.pow(s, -W[19]);
                if (grade >= 3) {
                    sInc = Math.max(1.0, sInc);
                }
                nextStability = round6(Math.max(MIN_STABILITY, s * sInc));
            } else {
                double retrievability = Math.pow(1.0 + FACTOR * elapsedDays / s, DECAY);
                if (grade == 1) {
                    double sf = W[11]
                            * Math.pow(d, -W[12])
                            * (Math.pow(s + 1.0, W[13]) - 1.0)
                            * Math.exp((1.0 - retrievability) * W[14]);
                    nextStability = round6(Math.min(s, Math.max(MIN_STABILITY, sf)));
                } else {
                    double hardPenalty = grade == 2 ? W[15] : 1.0;
                    double easyBonus = grade == 4 ? W[16] : 1.0;
                    double sr = s * (1.0
                            + Math.exp(W[8])
                            * (11.0 - d)
                            * Math.pow(s, -W[9])
                            * (Math.exp((1.0 - retrievability) * W[10]) - 1.0)
                            * hardPenalty
                            * easyBonus);
                    nextStability = round6(Math.max(s, Math.max(MIN_STABILITY, sr)));
                }
            }
            nextReps = before.reps() + 1;
            nextLapses = before.lapses() + (grade == 1 ? 1 : 0);
        }

        ReviewCardState nextState;
        int scheduledDays;
        Instant dueAt;
        if (grade == 1) {
            nextState = ReviewCardState.LEARNING;
            scheduledDays = 0;
            dueAt = reviewedAt.plusSeconds(AGAIN_LEARNING_SECONDS);
        } else {
            nextState = ReviewCardState.REVIEW;
            double rawDays = (nextStability / FACTOR) * (Math.pow(DESIRED_RETENTION, 1.0 / DECAY) - 1.0);
            int baseDays = (int) Math.min(MAX_INTERVAL_DAYS, Math.max(1L, Math.round(rawDays)));
            if (courseEndDate != null) {
                LocalDate today = clientLocalDate != null
                        ? clientLocalDate
                        : reviewedAt.atOffset(ZoneOffset.UTC).toLocalDate();
                if (!today.isAfter(courseEndDate)) {
                    long remainingDays = ChronoUnit.DAYS.between(today, courseEndDate);
                    long capDays = remainingDays >= 2 ? Math.max(1L, remainingDays / 2) : 1L;
                    scheduledDays = (int) Math.min(baseDays, capDays);
                } else {
                    scheduledDays = baseDays;
                }
            } else {
                scheduledDays = baseDays;
            }
            dueAt = reviewedAt.plus(scheduledDays, ChronoUnit.DAYS);
        }

        return new Result(
                nextState,
                nextDifficulty,
                nextStability,
                dueAt,
                reviewedAt,
                nextReps,
                nextLapses,
                elapsedDays,
                scheduledDays);
    }

    public static double round6(double value) {
        return Math.round(value * 1_000_000.0) / 1_000_000.0;
    }

    private static double clamp(double value, double min, double max) {
        return Math.min(max, Math.max(min, value));
    }
}
