package dev.firstmerge.api.sync;

import dev.firstmerge.api.catalog.Records.Claim;
import dev.firstmerge.api.catalog.Records.Comment;
import dev.firstmerge.api.catalog.Records.Issue;
import dev.firstmerge.api.catalog.Records.LinkedPr;
import dev.firstmerge.api.catalog.Records.PullRequest;
import dev.firstmerge.api.catalog.Records.Repo;
import dev.firstmerge.api.catalog.Records.SeedRepo;
import dev.firstmerge.api.github.GitHubText;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import tools.jackson.databind.JsonNode;

/** Turns GraphQL nodes into records. Static and pure, so tests feed it recorded JSON. */
final class GitHubMapper {

    static final Set<String> INSIDERS = Set.of("OWNER", "MEMBER", "COLLABORATOR");
    static final Set<String> BOT_LOGINS =
            Set.of("dependabot", "renovate", "github-actions", "changeset-bot", "codecov", "netlify", "vercel");
    static final int BODY_EXCERPT = 600;

    private GitHubMapper() {}

    static Repo repo(JsonNode r, SeedRepo seed) {
        boolean contributing = !r.path("contributingRoot").isNull() && !r.path("contributingRoot").isMissingNode()
                || !r.path("contributingGithub").isNull() && !r.path("contributingGithub").isMissingNode()
                || !r.path("contributingDocs").isNull() && !r.path("contributingDocs").isMissingNode();
        return new Repo(
                r.path("databaseId").asLong(),
                r.path("nameWithOwner").asString(),
                seed.stack(),
                text(r, "description"),
                r.path("stargazerCount").asInt(),
                r.path("defaultBranchRef").path("name").asString("main"),
                contributing,
                r.path("isArchived").asBoolean(false),
                time(r, "pushedAt"));
    }

    static Issue issue(JsonNode n, long repoId, ClaimDetector claims, Instant now) {
        List<String> labels = new ArrayList<>();
        n.path("labels").path("nodes").forEach(l -> labels.add(GitHubText.clean(l.path("name").asString())));
        JsonNode assignees = n.path("assignees").path("nodes");
        String assignee = assignees.isArray() && !assignees.isEmpty() ? assignees.get(0).path("login").asString() : null;
        List<Comment> comments = new ArrayList<>();
        n.path("comments").path("nodes").forEach(c -> comments.add(comment(c)));
        Claim claim = claims.detect(assignee, openPr(n, repoId), comments, now);
        String body = text(n, "body");
        return new Issue(
                n.path("databaseId").asLong(),
                repoId,
                n.path("number").asInt(),
                GitHubText.clean(n.path("title").asString()),
                body == null ? null : body.substring(0, Math.min(body.length(), BODY_EXCERPT)),
                labels,
                assignee,
                claim,
                n.path("comments").path("totalCount").asInt(),
                time(n, "createdAt"),
                time(n, "updatedAt"));
    }

    /**
     * The first open PR that will close this issue, or null. GitHub also returns merged PRs and PRs
     * inside forks here: a fork's own PR never reaches this repo, so neither kind counts.
     */
    private static LinkedPr openPr(JsonNode issue, long repoId) {
        for (JsonNode pr : issue.path("closedByPullRequestsReferences").path("nodes")) {
            if ("OPEN".equals(pr.path("state").asString(""))
                    && pr.path("repository").path("databaseId").asLong(-1) == repoId) {
                return new LinkedPr(text(pr, "url"), text(pr.path("author"), "login"));
            }
        }
        return null;
    }

    /** Empty for bot-authored PRs and PRs whose author account was deleted. */
    static Optional<PullRequest> pullRequest(JsonNode n, long repoId) {
        JsonNode author = n.path("author");
        if (author.isNull() || author.isMissingNode() || isBot(author)) {
            return Optional.empty();
        }
        String login = author.path("login").asString();
        Instant created = time(n, "createdAt");
        Instant reply = null;
        List<JsonNode> replies = new ArrayList<>();
        n.path("comments").path("nodes").forEach(replies::add);
        n.path("reviews").path("nodes").forEach(replies::add);
        for (JsonNode r : replies) {
            JsonNode who = r.path("author");
            if (who.isNull() || who.isMissingNode() || isBot(who) || login.equals(who.path("login").asString())) {
                continue;
            }
            if (!INSIDERS.contains(r.path("authorAssociation").asString())) {
                continue;
            }
            Instant at = time(r, "createdAt");
            if (at != null && (reply == null || at.isBefore(reply))) {
                reply = at;
            }
        }
        return Optional.of(new PullRequest(
                repoId,
                n.path("number").asInt(),
                login,
                INSIDERS.contains(n.path("authorAssociation").asString()),
                created,
                time(n, "updatedAt"),
                time(n, "mergedAt"),
                time(n, "closedAt"),
                reply));
    }

    static Comment comment(JsonNode c) {
        JsonNode author = c.path("author");
        boolean missing = author.isNull() || author.isMissingNode();
        return new Comment(
                text(c, "url"),
                time(c, "createdAt"),
                text(c, "body"),
                missing ? null : author.path("login").asString(),
                INSIDERS.contains(c.path("authorAssociation").asString()),
                !missing && isBot(author));
    }

    static boolean isBot(JsonNode author) {
        String login = author.path("login").asString("");
        return "Bot".equals(author.path("__typename").asString()) || login.endsWith("[bot]") || BOT_LOGINS.contains(login);
    }

    static Instant time(JsonNode node, String field) {
        JsonNode v = node.path(field);
        return v.isNull() || v.isMissingNode() ? null : Instant.parse(v.asString());
    }

    private static String text(JsonNode node, String field) {
        JsonNode v = node.path(field);
        return v.isNull() || v.isMissingNode() ? null : GitHubText.clean(v.asString());
    }
}
