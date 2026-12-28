package dev.firstmerge.api.track;

import dev.firstmerge.api.github.GitHubGraphQlClient;
import dev.firstmerge.api.github.GitHubText;
import dev.firstmerge.api.github.Queries;
import dev.firstmerge.api.track.TrackedPr.Comment;
import dev.firstmerge.api.track.TrackedPr.Review;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/** Reads one PR with the app's token. Text from GitHub is kept as data and capped in size. */
@Component
class PrFetcher {

    static final int MAX_BODY = 4000;
    static final int MAX_TITLE = 300;

    private final GitHubGraphQlClient github;

    PrFetcher(GitHubGraphQlClient github) {
        this.github = github;
    }

    /** Empty when the repo or PR does not exist (or is not public). */
    Optional<PrSnapshot> fetch(PrRef ref) {
        JsonNode data = github.query(
                Queries.PULL_REQUEST, Map.of("owner", ref.owner(), "name", ref.name(), "number", ref.number()));
        JsonNode repo = data.path("repository");
        JsonNode pr = repo.path("pullRequest");
        if (pr.isMissingNode() || pr.isNull()) {
            return Optional.empty();
        }
        String author = login(pr.path("author"));
        List<Review> reviews = new ArrayList<>();
        for (JsonNode r : pr.path("reviews").path("nodes")) {
            String reviewer = login(r.path("author"));
            // The author's own replies are not reviews; pending drafts have no date.
            if (reviewer == null || reviewer.equalsIgnoreCase(author) || text(r, "submittedAt") == null) {
                continue;
            }
            List<Comment> comments = new ArrayList<>();
            for (JsonNode c : r.path("comments").path("nodes")) {
                comments.add(new Comment(
                        cap(text(c, "path"), 300),
                        c.path("line").isInt() ? c.path("line").asInt() : null,
                        cap(text(c, "body"), MAX_BODY),
                        text(c, "url")));
            }
            reviews.add(new Review(
                    reviewer, text(r, "state"), instant(r, "submittedAt"), cap(text(r, "body"), MAX_BODY),
                    text(r, "url"), comments));
        }
        JsonNode issues = pr.path("closingIssuesReferences").path("nodes");
        JsonNode rollup = pr.path("commits").path("nodes").path(0).path("commit").path("statusCheckRollup");
        return Optional.of(new PrSnapshot(
                text(repo, "nameWithOwner"),
                pr.path("number").asInt(),
                cap(text(pr, "title"), MAX_TITLE),
                text(pr, "url"),
                author,
                text(pr, "state"),
                pr.path("isDraft").asBoolean(false),
                text(pr, "reviewDecision"),
                text(rollup, "state"),
                issues.isArray() && !issues.isEmpty() ? issues.get(0).path("number").asInt() : null,
                pr.path("additions").asInt(0),
                pr.path("deletions").asInt(0),
                pr.path("changedFiles").asInt(0),
                instant(pr, "createdAt"),
                instant(pr, "mergedAt"),
                instant(pr, "closedAt"),
                login(pr.path("mergedBy")),
                reviews));
    }

    private static String login(JsonNode actor) {
        return text(actor, "login"); // null for deleted ("ghost") accounts
    }

    private static String text(JsonNode node, String field) {
        JsonNode v = node.path(field);
        return v.isString() ? GitHubText.clean(v.asString()) : null;
    }

    private static Instant instant(JsonNode node, String field) {
        String v = text(node, field);
        return v == null ? null : Instant.parse(v);
    }

    private static String cap(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max) + "…";
    }
}
