package com.auralis.app.review;

import com.auralis.app.review.internal.Fsrs6Scheduler;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

class Fsrs6SchedulerTests {

    private static final Instant T0 = Instant.parse("2026-12-01T08:00:00Z");

    @Test
    void initialRatingsMatchFsrs6DefaultWeights() {
        var again = Fsrs6Scheduler.schedule(null, ReviewRating.AGAIN, T0, LocalDate.of(2026, 12, 1), null);
        assertThat(again.state()).isEqualTo(ReviewCardState.LEARNING);
        assertThat(again.stability()).isEqualTo(0.212);
        assertThat(again.difficulty()).isCloseTo(6.4133, within(1e-6));
        assertThat(again.elapsedDays()).isZero();
        assertThat(again.scheduledDays()).isZero();
        assertThat(again.dueAt()).isEqualTo(T0.plusSeconds(600));
        assertThat(again.reps()).isEqualTo(1);
        assertThat(again.lapses()).isEqualTo(1);

        var hard = Fsrs6Scheduler.schedule(null, ReviewRating.HARD, T0, LocalDate.of(2026, 12, 1), null);
        assertThat(hard.state()).isEqualTo(ReviewCardState.REVIEW);
        assertThat(hard.stability()).isEqualTo(1.2931);
        assertThat(hard.scheduledDays()).isEqualTo(1);
        assertThat(hard.lapses()).isZero();

        var good = Fsrs6Scheduler.schedule(null, ReviewRating.GOOD, T0, LocalDate.of(2026, 12, 1), null);
        assertThat(good.state()).isEqualTo(ReviewCardState.REVIEW);
        assertThat(good.stability()).isEqualTo(2.3065);
        assertThat(good.scheduledDays()).isEqualTo(2);

        var easy = Fsrs6Scheduler.schedule(null, ReviewRating.EASY, T0, LocalDate.of(2026, 12, 1), null);
        assertThat(easy.state()).isEqualTo(ReviewCardState.REVIEW);
        assertThat(easy.stability()).isEqualTo(8.2956);
        assertThat(easy.scheduledDays()).isEqualTo(8);
        assertThat(easy.difficulty()).isCloseTo(1.0, within(1e-6));
    }

    @Test
    void sameDayReviewsUseShortTermFormulaAndPreventFakeGraduation() {
        var first = Fsrs6Scheduler.schedule(null, ReviewRating.GOOD, T0, LocalDate.of(2026, 12, 1), null);
        var before = new Fsrs6Scheduler.Snapshot(
                first.state(), first.difficulty(), first.stability(), first.dueAt(),
                first.lastReviewedAt(), first.reps(), first.lapses());

        var second = Fsrs6Scheduler.schedule(before, ReviewRating.GOOD, T0.plusSeconds(3600), LocalDate.of(2026, 12, 1), null);
        assertThat(second.elapsedDays()).isCloseTo(1.0 / 24.0, within(1e-6));
        assertThat(second.stability()).isGreaterThanOrEqualTo(first.stability());
        // Same-day repeat must stay well below 14-day mastery threshold.
        assertThat(second.stability()).isLessThan(5.0);
        assertThat(second.reps()).isEqualTo(2);

        var thirdAgain = Fsrs6Scheduler.schedule(
                new Fsrs6Scheduler.Snapshot(
                        second.state(), second.difficulty(), second.stability(), second.dueAt(),
                        second.lastReviewedAt(), second.reps(), second.lapses()),
                ReviewRating.AGAIN,
                T0.plusSeconds(7200),
                LocalDate.of(2026, 12, 1),
                null);
        assertThat(thirdAgain.state()).isEqualTo(ReviewCardState.LEARNING);
        assertThat(thirdAgain.stability()).isLessThan(second.stability());
        assertThat(thirdAgain.lapses()).isEqualTo(1);
    }

    @Test
    void crossDaySuccessAndEarlyReviewScaleProportionallyWithElapsedDays() {
        var first = Fsrs6Scheduler.schedule(null, ReviewRating.GOOD, T0, LocalDate.of(2026, 12, 1), null);
        var snapshot = new Fsrs6Scheduler.Snapshot(
                first.state(), first.difficulty(), first.stability(), first.dueAt(),
                first.lastReviewedAt(), first.reps(), first.lapses());

        var early = Fsrs6Scheduler.schedule(snapshot, ReviewRating.GOOD, T0.plusSeconds(86400), LocalDate.of(2026, 12, 2), null);
        var onTime = Fsrs6Scheduler.schedule(snapshot, ReviewRating.GOOD, T0.plusSeconds(3 * 86400L), LocalDate.of(2026, 12, 4), null);
        assertThat(early.stability()).isGreaterThan(first.stability());
        assertThat(onTime.stability()).isGreaterThan(early.stability());
        assertThat(onTime.scheduledDays()).isGreaterThan(early.scheduledDays());

        var lapsed = Fsrs6Scheduler.schedule(
                new Fsrs6Scheduler.Snapshot(
                        onTime.state(), onTime.difficulty(), onTime.stability(), onTime.dueAt(),
                        onTime.lastReviewedAt(), onTime.reps(), onTime.lapses()),
                ReviewRating.AGAIN,
                T0.plusSeconds(10 * 86400L),
                LocalDate.of(2026, 12, 11),
                null);
        assertThat(lapsed.state()).isEqualTo(ReviewCardState.LEARNING);
        assertThat(lapsed.stability()).isLessThan(onTime.stability());
        assertThat(lapsed.lapses()).isEqualTo(1);
    }

    @Test
    void courseEndDateCapsMultiDayIntervalsByFiniteHorizon() {
        var tenDaysOut = Fsrs6Scheduler.schedule(null, ReviewRating.EASY, T0, LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 11));
        // baseDays for EASY is 8, remainingDays = 10 -> cap = 5
        assertThat(tenDaysOut.scheduledDays()).isEqualTo(5);

        var threeDaysOut = Fsrs6Scheduler.schedule(null, ReviewRating.EASY, T0, LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 4));
        assertThat(threeDaysOut.scheduledDays()).isEqualTo(1);

        var oneDayOut = Fsrs6Scheduler.schedule(null, ReviewRating.EASY, T0, LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 2));
        assertThat(oneDayOut.scheduledDays()).isEqualTo(1);

        var sameDayEnd = Fsrs6Scheduler.schedule(null, ReviewRating.EASY, T0, LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 1));
        assertThat(sameDayEnd.scheduledDays()).isEqualTo(1);

        // Past courseEndDate falls back to uncapped baseDays.
        var pastEnd = Fsrs6Scheduler.schedule(null, ReviewRating.EASY, T0, LocalDate.of(2026, 12, 1), LocalDate.of(2026, 11, 30));
        assertThat(pastEnd.scheduledDays()).isEqualTo(8);
    }
}
