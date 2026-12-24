package dev.firstmerge.api.track;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;

/** A tracked PR as the Merge screen shows it. All of it is public GitHub data. */
public record TrackedPr(
        long id,
        String repo,
        int number,
        String title,
        String url,
        String state,
        boolean draft,
        String reviewDecision,
        String checks,
        Integer issueNumber,
        int additions,
        int deletions,
        int changedFiles,
        Instant createdAt,
        Instant mergedAt,
        Instant closedAt,
        String mergedBy,
        List<Review> reviews,
        Instant lastSyncedAt) {

    TrackedPr withReviews(List<Review> newReviews) {
        return new TrackedPr(id, repo, number, title, url, state, draft, reviewDecision, checks, issueNumber, additions,
                deletions, changedFiles, createdAt, mergedAt, closedAt, mergedBy, newReviews, lastSyncedAt);
    }

    /**
     * A review by someone other than the PR's author, with its inline comments. {@code explanation} is the review
     * explainer's plain-words version (D24); it is added when the PR is read and never stored with the review.
     */
    public record Review(
            String author,
            String state,
            Instant at,
            String body,
            String url,
            List<Comment> comments,
            @JsonInclude(JsonInclude.Include.NON_NULL) Explanation explanation) {

        public Review(String author, String state, Instant at, String body, String url, List<Comment> comments) {
            this(author, state, at, body, url, comments, null);
        }

        Review withExplanation(Explanation e) {
            return new Review(author, state, at, body, url, comments, e);
        }
    }

    /** What the review asks, in plain words, written by an LLM and checked by the job before it was stored. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Explanation(String summary, List<Action> actions) {}

    /** One thing to do; {@code comment} is the 1-based number of the inline comment it comes from. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Action(String text, Integer comment) {}

    public record Comment(String path, Integer line, String body, String url) {}
}
