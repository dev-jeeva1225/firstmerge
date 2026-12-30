package dev.firstmerge.api.sync;

import static org.assertj.core.api.Assertions.assertThat;

import dev.firstmerge.api.catalog.Records.Comment;
import dev.firstmerge.api.catalog.Records.LinkedPr;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.Test;

class ClaimDetectorTest {

    static final Instant NOW = Instant.parse("2026-12-23T00:00:00Z");
    final ClaimDetector detector = new ClaimDetector(Duration.ofDays(21));

    static Comment by(String author, String body, int daysAgo) {
        return new Comment("https://github.com/a/b/issues/1#c" + daysAgo, NOW.minus(Duration.ofDays(daysAgo)), body,
                author, false, false);
    }

    @Test
    void assigneeAlwaysClaims() {
        var claim = detector.detect("bob", null, List.of(), NOW);
        assertThat(claim.claimed()).isTrue();
        assertThat(claim.by()).isEqualTo("bob");
        assertThat(claim.evidence()).isEqualTo("assignee");
    }

    @Test
    void anOpenPrThatClosesTheIssueClaims() {
        var pr = new LinkedPr("https://github.com/a/b/pull/9", "erin");
        var claim = detector.detect(null, pr, List.of(by("carol", "Can I work on this?", 2)), NOW);
        assertThat(claim.claimed()).isTrue();
        assertThat(claim.by()).isEqualTo("erin");
        assertThat(claim.evidence()).isEqualTo("https://github.com/a/b/pull/9");
        assertThat(detector.detect("bob", pr, List.of(), NOW).evidence()).as("assignee first").isEqualTo("assignee");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "Can I work on this?",
        "Hi! I'd like to work on this issue.",
        "I’d love to take this one",
        "Please assign me",
        "Could you assign this to me?",
        "I'll pick up this one tonight",
        "I'm working on this, PR soon",
        "/assign",
        "Hey, I am interested in working on this.",
        "I would like to work on this",
        "I want to work on this issue",
        "Can I be assigned this?",
        "Could you assign this to me?",
        "May I please work on it?",
        "I'd like to try to fix this"
    })
    void recentClaimCommentsClaim(String body) {
        var claim = detector.detect(null, null, List.of(by("carol", body, 2)), NOW);
        assertThat(claim.claimed()).as(body).isTrue();
        assertThat(claim.by()).isEqualTo("carol");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "Is this still relevant?",
        "This also happens on Windows.",
        "Thanks for the report!",
        "Someone can work on this if they want.",
        "Can I take a look at the logs?",
        "I'll take a look tomorrow",
        "Let me try with the latest version",
        "Could I try a different config as a workaround?",
        "Let me try it again on main"
    })
    void ordinaryCommentsDoNotClaim(String body) {
        assertThat(detector.detect(null, null, List.of(by("carol", body, 2)), NOW).claimed()).as(body).isFalse();
    }

    @Test
    void oldClaimsExpire() {
        assertThat(detector.detect(null, null, List.of(by("carol", "Can I work on this?", 40)), NOW).claimed()).isFalse();
    }

    @Test
    void maintainerAndBotCommentsAreIgnored() {
        var maintainer = new Comment("u", NOW.minus(Duration.ofDays(1)), "I'll take this", "maint", true, false);
        var bot = new Comment("u", NOW.minus(Duration.ofDays(1)), "/assign", "bot", false, true);
        assertThat(detector.detect(null, null, List.of(maintainer, bot), NOW).claimed()).isFalse();
    }

    @Test
    void latestClaimantWins() {
        var claim = detector.detect(null, null,
                List.of(by("carol", "Can I work on this?", 10), by("dave", "Can I take this?", 3)), NOW);
        assertThat(claim.by()).isEqualTo("dave");
    }
}
