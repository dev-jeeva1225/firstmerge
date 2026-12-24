package dev.firstmerge.api.track;

import dev.firstmerge.api.track.TrackedPr.Review;
import java.time.Instant;
import java.util.List;

/** What GitHub says about a PR right now. */
record PrSnapshot(
        String repo,
        int number,
        String title,
        String url,
        String author,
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
        List<Review> reviews) {}
