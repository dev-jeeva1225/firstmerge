package dev.firstmerge.api.profile;

import java.time.Instant;
import java.util.List;

/**
 * A contributor's public profile: their merged PRs among the ones they tracked. Every PR here was checked against
 * GitHub when it was tracked (the user opened it, on a listed repo; D23), so the profile cannot claim a merge that did
 * not happen.
 */
public record Profile(
        int schemaVersion, String login, String name, String avatarUrl, Instant firstMergedAt, List<MergedPr> merged) {

    /** Bump when the shape changes in a way old clients cannot read; the web app checks it. */
    public static final int SCHEMA_VERSION = 1;

    /** One merged PR. {@code reviews} counts reviews by people other than the author. */
    public record MergedPr(
            String repo,
            int number,
            String title,
            String url,
            Instant createdAt,
            Instant mergedAt,
            int additions,
            int deletions,
            int changedFiles,
            int reviews) {}
}
