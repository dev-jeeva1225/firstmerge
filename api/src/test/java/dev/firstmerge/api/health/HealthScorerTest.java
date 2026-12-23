package dev.firstmerge.api.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import dev.firstmerge.api.catalog.Records.PullRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class HealthScorerTest {

    static final Instant NOW = Instant.parse("2026-12-23T00:00:00Z");
    final HealthScorer scorer = new HealthScorer(Duration.ofDays(90), 3, 5);
    int number = 1;

    PullRequest pr(String author, boolean insider, int daysAgo, Boolean merged, Double replyHours) {
        Instant created = NOW.minus(Duration.ofDays(daysAgo));
        Instant decided = created.plus(Duration.ofDays(1));
        return new PullRequest(1, number++, author, insider, created, created,
                Boolean.TRUE.equals(merged) ? decided : null,
                merged == null ? null : decided,
                replyHours == null ? null : created.plus(Duration.ofMinutes((long) (replyHours * 60))));
    }

    @Test
    void scoresNewcomerMergeRateAndReplyTime() {
        var history = List.of(
                pr("u1", false, 30, true, 2.0),
                pr("u2", false, 20, true, 2.0),
                pr("u3", false, 10, true, 2.0),
                pr("u4", false, 5, false, 10.0),
                pr("u1", false, 3, true, 50.0),    // not a newcomer: u1 already merged
                pr("maint", true, 2, true, null)); // maintainers are excluded
        var h = scorer.score(1, history, NOW);
        assertThat(h.newcomerPrCount()).isEqualTo(4);
        assertThat(h.newcomerMergeRate()).isEqualTo(0.667);   // (3 + 1) / (4 + 2)
        assertThat(h.medianFirstReplyHours()).isEqualTo(2.0);
        assertThat(h.outsidePrCount()).isEqualTo(5);
        assertThat(h.score()).isCloseTo(60 * 0.667 + 40 / (1 + 2.0 / 24), within(0.1));
        assertThat(h.closedToOutsiders()).isFalse();
    }

    @Test
    void tooFewNewcomerPrsGivesNoScore() {
        var h = scorer.score(1, List.of(pr("u1", false, 5, true, 1.0)), NOW);
        assertThat(h.score()).isNull();
        assertThat(h.newcomerMergeRate()).isEqualTo(0.667); // smoothed: 1 of 1 is not 100%
    }

    @Test
    void repoThatMergesNoOutsidersIsClosed() {
        var history = new ArrayList<PullRequest>();
        for (int i = 0; i < 6; i++) {
            history.add(pr("u" + i, false, 10 + i, false, 5.0));
        }
        assertThat(scorer.score(1, history, NOW).closedToOutsiders()).isTrue();
    }

    @Test
    void prsOutsideTheWindowAreIgnoredButCountAsHistory() {
        var history = List.of(
                pr("u1", false, 200, true, 1.0),   // old merge: u1 is no longer a newcomer
                pr("u1", false, 10, false, 1.0));
        var h = scorer.score(1, history, NOW);
        assertThat(h.newcomerPrCount()).isZero();
        assertThat(h.outsidePrCount()).isEqualTo(1);
    }

    @Test
    void openPrsCountForReplyTimeButNotMergeRate() {
        var h = scorer.score(1, List.of(pr("u1", false, 3, null, 4.0)), NOW);
        assertThat(h.newcomerPrCount()).isZero();
        assertThat(h.newcomerMergeRate()).isNull();
        assertThat(h.medianFirstReplyHours()).isEqualTo(4.0);
    }

    @Test
    void priorContributorsAreNeverNewcomers() {
        var h = scorer.score(1, List.of(pr("veteran", false, 5, true, 1.0)), java.util.Set.of("veteran"), NOW);
        assertThat(h.newcomerPrCount()).isZero();
    }

    @Test
    void unansweredPrsCountWithTheirWaitingTime() {
        var history = new ArrayList<PullRequest>();
        history.add(pr("fast", false, 30, true, 1.0));
        for (int i = 0; i < 9; i++) {
            history.add(pr("ignored" + i, false, 20 + i, false, null)); // closed after 1 day, no reply
        }
        var h = scorer.score(1, history, NOW);
        assertThat(h.medianFirstReplyHours()).isEqualTo(24.0);
    }
}
