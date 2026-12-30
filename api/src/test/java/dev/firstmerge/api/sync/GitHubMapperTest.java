package dev.firstmerge.api.sync;

import static org.assertj.core.api.Assertions.assertThat;

import dev.firstmerge.api.catalog.Records.Claim;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class GitHubMapperTest {

    static final long REPO = 1;

    static Claim claimWith(String prs) {
        var issue = JsonMapper.shared().readTree("""
                {"databaseId": 10, "number": 10, "title": "t", "assignees": {"nodes": []}, "comments": {"nodes": []},
                 "closedByPullRequestsReferences": {"nodes": [%s]}}
                """.formatted(prs));
        var detector = new ClaimDetector(Duration.ofDays(21));
        return GitHubMapper.issue(issue, REPO, detector, Instant.parse("2026-12-23T00:00:00Z")).claim();
    }

    static String pr(int number, String state, long repo, String author) {
        return """
                {"url": "https://github.com/a/b/pull/%d", "state": "%s", "author": %s, "repository": {"databaseId": %d}}
                """.formatted(number, state, author, repo);
    }

    @Test
    void anOpenPrInTheSameRepoClaimsTheIssue() {
        String erin = "{\"login\": \"erin\"}";
        var claim = claimWith(pr(7, "MERGED", REPO, erin) + "," + pr(8, "OPEN", REPO, erin));
        assertThat(claim).isEqualTo(new Claim(true, "erin", "https://github.com/a/b/pull/8"));
    }

    @Test
    void aDeletedAuthorStillClaims() {
        assertThat(claimWith(pr(8, "OPEN", REPO, "null")))
                .isEqualTo(new Claim(true, null, "https://github.com/a/b/pull/8"));
    }

    @Test
    void mergedClosedAndForkPrsDoNotClaim() {
        String erin = "{\"login\": \"erin\"}";
        assertThat(claimWith(pr(7, "MERGED", REPO, erin)).claimed()).isFalse();
        assertThat(claimWith(pr(7, "CLOSED", REPO, erin)).claimed()).isFalse();
        assertThat(claimWith(pr(1, "OPEN", 999, erin)).claimed()).isFalse();
        assertThat(claimWith("").claimed()).isFalse();
    }
}
