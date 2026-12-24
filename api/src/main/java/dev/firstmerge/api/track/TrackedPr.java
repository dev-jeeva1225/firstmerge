package dev.firstmerge.api.track;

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

    /** A review by someone other than the PR's author, with its inline comments. */
    public record Review(String author, String state, Instant at, String body, String url, List<Comment> comments) {}

    public record Comment(String path, Integer line, String body, String url) {}
}
