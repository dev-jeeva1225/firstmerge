package dev.firstmerge.api.catalog;

import java.time.Instant;
import java.util.List;

/** Plain data carried between the sync, the scorer and the database. */
public final class Records {

    private Records() {}

    public record SeedRepo(String fullName, List<String> stack) {
        public String owner() {
            return fullName.substring(0, fullName.indexOf('/'));
        }

        public String name() {
            return fullName.substring(fullName.indexOf('/') + 1);
        }
    }

    public record Repo(
            long id,
            String fullName,
            List<String> stack,
            String description,
            int stars,
            String defaultBranch,
            boolean hasContributing,
            boolean archived,
            Instant lastActivityAt) {}

    public record Comment(String url, Instant createdAt, String body, String author, boolean insider, boolean bot) {}

    /** An open PR in the issue's own repo that will close the issue when it merges. */
    public record LinkedPr(String url, String author) {}

    public record Claim(boolean claimed, String by, String evidence) {
        public static final Claim NONE = new Claim(false, null, null);
    }

    public record Issue(
            long id,
            long repoId,
            int number,
            String title,
            String bodyExcerpt,
            List<String> labels,
            String assignee,
            Claim claim,
            int commentCount,
            Instant createdAt,
            Instant updatedAt) {}

    public record PullRequest(
            long repoId,
            int number,
            String author,
            boolean authorIsInsider,
            Instant createdAt,
            Instant updatedAt,
            Instant mergedAt,
            Instant closedAt,
            Instant firstMaintainerReplyAt) {}

    public record Health(
            long repoId,
            Double medianFirstReplyHours,
            Double newcomerMergeRate,
            int newcomerPrCount,
            int outsidePrCount,
            Double score,
            boolean closedToOutsiders,
            Instant computedAt) {}
}
