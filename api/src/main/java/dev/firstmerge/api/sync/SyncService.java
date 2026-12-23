package dev.firstmerge.api.sync;

import dev.firstmerge.api.catalog.CatalogDao;
import dev.firstmerge.api.catalog.Records.Issue;
import dev.firstmerge.api.catalog.Records.PullRequest;
import dev.firstmerge.api.catalog.Records.Repo;
import dev.firstmerge.api.catalog.Records.SeedRepo;
import dev.firstmerge.api.config.FirstMergeProperties;
import dev.firstmerge.api.github.GitHubException;
import dev.firstmerge.api.github.GitHubGraphQlClient;
import dev.firstmerge.api.github.Queries;
import dev.firstmerge.api.github.RateLimitLowException;
import dev.firstmerge.api.health.HealthScorer;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/**
 * One sync run: for each curated repo, fetch open beginner issues and new PR history, detect
 * claims, store everything, and recompute repo health. A failing repo is logged and skipped;
 * a low GraphQL budget stops the run cleanly (status PARTIAL). The run is idempotent.
 */
@Service
public class SyncService {

    private static final Logger log = LoggerFactory.getLogger(SyncService.class);

    public record Result(String status, int ok, int failed) {}

    private final GitHubGraphQlClient github;
    private final CatalogDao dao;
    private final Clock clock;
    private final FirstMergeProperties.Sync props;
    private final ClaimDetector claims;
    private final HealthScorer scorer;
    private final java.time.Duration healthWindow;

    public SyncService(GitHubGraphQlClient github, CatalogDao dao, Clock clock, FirstMergeProperties properties) {
        this.github = github;
        this.dao = dao;
        this.clock = clock;
        this.props = properties.sync();
        this.claims = new ClaimDetector(props.claimTtl());
        var h = properties.health();
        this.scorer = new HealthScorer(h.window(), h.minNewcomerPrs(), h.closedToOutsidersMinDecided());
        this.healthWindow = h.window();
    }

    public Result syncAll(List<SeedRepo> seeds) {
        Instant started = clock.instant();
        long run = dao.startRun(started);
        int ok = 0;
        int failed = 0;
        String status = "OK";
        String message = null;
        for (SeedRepo seed : seeds) {
            try {
                syncRepo(seed);
                ok++;
            } catch (RateLimitLowException e) {
                status = "PARTIAL";
                message = e.getMessage();
                log.warn("Stopping sync: {}", e.getMessage());
                break;
            } catch (GitHubException | DataAccessException | IllegalArgumentException e) {
                failed++;
                log.warn("Sync failed for {}: {}", seed.fullName(), e.getMessage());
            }
        }
        if (failed > 0 && "OK".equals(status)) {
            status = ok == 0 ? "FAILED" : "PARTIAL";
        }
        int left = github.lastRemaining();
        dao.finishRun(run, status, ok, failed, left < 0 ? null : left, message);
        log.info("Sync {}: {} ok, {} failed, {} GraphQL points left", status, ok, failed, left);
        return new Result(status, ok, failed);
    }

    void syncRepo(SeedRepo seed) {
        Instant now = clock.instant();

        // Repo metadata and open beginner issues (paged).
        Repo repo = null;
        List<Issue> issues = new ArrayList<>();
        String after = null;
        for (int page = 0; page < props.maxIssuePages(); page++) {
            JsonNode r = repository(Queries.REPO_ISSUES, seed, after, true);
            if (repo == null) {
                repo = GitHubMapper.repo(r, seed);
                dao.upsertRepo(repo);
            }
            for (JsonNode n : r.path("issues").path("nodes")) {
                issues.add(GitHubMapper.issue(n, repo.id(), claims, now));
            }
            JsonNode info = r.path("issues").path("pageInfo");
            if (!info.path("hasNextPage").asBoolean()) {
                break;
            }
            after = info.path("endCursor").asString();
        }
        dao.replaceOpenIssues(repo.id(), issues);

        // PR history since the last run (or the backfill window on the first run).
        Instant cutoff = dao.prsSyncedUntil(repo.id()).orElse(now.minus(props.prBackfill()));
        Map<Integer, PullRequest> prs = new HashMap<>();
        Instant newest = null;
        after = null;
        pages:
        for (int page = 0; page < props.maxPrPages(); page++) {
            JsonNode r = repository(Queries.REPO_PULL_REQUESTS, seed, after, false);
            for (JsonNode n : r.path("pullRequests").path("nodes")) {
                Instant updated = GitHubMapper.time(n, "updatedAt");
                if (updated != null && updated.isBefore(cutoff)) {
                    break pages;
                }
                if (updated != null && (newest == null || updated.isAfter(newest))) {
                    newest = updated;
                }
                GitHubMapper.pullRequest(n, repo.id()).ifPresent(pr -> prs.put(pr.number(), pr));
            }
            JsonNode info = r.path("pullRequests").path("pageInfo");
            if (!info.path("hasNextPage").asBoolean()) {
                break;
            }
            after = info.path("endCursor").asString();
        }
        dao.upsertPullRequests(repo.id(), prs.values(), newest);

        checkPriorContributors(repo, now);
        dao.saveHealth(scorer.score(repo.id(), dao.pullRequests(repo.id()), dao.priorContributors(repo.id()), now));
        log.info("Synced {}: {} open beginner issues, {} PRs updated", seed.fullName(), issues.size(), prs.size());
    }

    /** GitHub logins: letters, digits and single hyphens, max 39 characters. */
    private static final java.util.regex.Pattern LOGIN = java.util.regex.Pattern.compile("[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})");
    private static final int PRIOR_BATCH = 20;

    private void checkPriorContributors(Repo repo, Instant now) {
        Instant backfillStart = now.minus(props.prBackfill());
        Instant windowStart = now.minus(healthWindow);
        List<String> authors = dao.uncheckedOutsideAuthors(repo.id(), windowStart).stream()
                .filter(a -> LOGIN.matcher(a).matches())
                .toList();
        String before = backfillStart.toString().substring(0, 10);
        for (int i = 0; i < authors.size(); i += PRIOR_BATCH) {
            List<String> batch = authors.subList(i, Math.min(i + PRIOR_BATCH, authors.size()));
            JsonNode data = github.query(Queries.priorMerges(repo.fullName(), batch, before), Map.of());
            Map<String, Boolean> results = new HashMap<>();
            for (int j = 0; j < batch.size(); j++) {
                results.put(batch.get(j), data.path("a" + j).path("issueCount").asInt() > 0);
            }
            dao.savePriorContributors(repo.id(), results, now);
        }
    }

    private JsonNode repository(String query, SeedRepo seed, String after, boolean withLabels) {
        Map<String, Object> vars = new HashMap<>();
        vars.put("owner", seed.owner());
        vars.put("name", seed.name());
        vars.put("after", after);
        if (withLabels) {
            vars.put("labels", props.beginnerLabels());
        }
        JsonNode repository = github.query(query, vars).path("repository");
        if (repository.isNull() || repository.isMissingNode()) {
            throw new GitHubException("Repository not found or not accessible: " + seed.fullName());
        }
        return repository;
    }
}
