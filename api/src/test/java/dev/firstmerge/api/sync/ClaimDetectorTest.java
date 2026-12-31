package dev.firstmerge.api.sync;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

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
        "I'd like to try to fix this",
        "Claiming this.\n\nPlan: pass the read error through.",
        "Hi, picking this up.",
        "Working on this one.",
        "I have claimed this issue and I have started working on it",
        "I've been working on a fix for this layout.",
        "Kindly assign me",
        "Assign me",
        "/claim",
        "hi I would   love to work on this",
        "I see this is marked help wanted and would like to work on it.",
        "I'd love to take a stab at this if nobody is on it",
        "I'd like to give it a try.",
        "I'd like to write this one. Is it still free?",
        "I'm interested in owning this issue.",
        "wanna pick up this issue",
        "Opened #8819 for this.",
        "I've just opened #12 to fix this",
        "Hi, want to work on this. Is it free?",
        "I opened a PR to fix this: https://github.com/a/b/pull/9"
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
        "Let me try it again on main",
        // One part of a checklist issue: the rest is still free.
        "I'll take `locales/fr/chat.json` next, the other files are free for anyone.",
        "I'm taking this part: setup and sign-in.",
        "Could I claim PyCircuitData to start with?",
        "I'll write it up separately once I have checked it.",
        "Does anyone know if someone is working on this?",
        "This takes a while. Is it still wanted?",
        "Opened #12 for the docs area.",
        // Inviting, asking or reporting about others.
        "If anyone would like to work on this, go ahead.",
        "@bob, want to pick this up?",
        "@bob, working on this?",
        "Has anyone opened a PR for this?",
        "Nobody has opened a PR for this yet.",
        "I have not opened a PR for this",
        "I'm no longer working on it"
    })
    void ordinaryCommentsDoNotClaim(String body) {
        assertThat(detector.detect(null, null, List.of(by("carol", body, 2)), NOW).claimed()).as(body).isFalse();
    }

    @Test
    void aQuotedClaimIsNotTheCommentersOwn() {
        var reply = by("carol", "> Can I work on this?\n\nIs that still the plan?", 1);
        assertThat(detector.detect(null, null, List.of(reply), NOW).claimed()).isFalse();
        var both = by("carol", "> Is anyone on this?\n\nI'd like to work on this.", 1);
        assertThat(detector.detect(null, null, List.of(both), NOW).claimed()).isTrue();
    }

    @Test
    void theClaimCommentFirstMergeOffersCounts() {
        // Same text as claimText in web/src/screens/BuildScreen.tsx.
        var ours = by("carol", "Hi! I would like to work on #12. My plan: add a test. Is it OK if I take it?", 1);
        assertThat(detector.detect(null, null, List.of(ours), NOW).claimed()).isTrue();
    }

    @Test
    void aHugeCommentIsReadQuickly() {
        // GitHub allows 65,536 characters, and anyone can write one.
        for (String unit : List.of("\n", " \n", "> ", "opened a pr ")) {
            String body = unit.repeat(65_536 / unit.length());
            assertTimeoutPreemptively(Duration.ofSeconds(2), () -> ClaimDetector.claims(body));
        }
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
