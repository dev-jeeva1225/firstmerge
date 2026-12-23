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
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

/**
 * One sync run: for each curated repo, fetch open beginner issues and new PR history, detect
 * claims, store everything, and recompute repo health.
 *
 * <ul>
 *   <li>Any failure in one repo is logged and skipped; the run continues.
 *   <li>A low GraphQL budget stops the run cleanly with status PARTIAL; the next run continues.
 *   <li>The run is always closed in {@code sync_run}, even on an unexpected error.
 *   <li>The run is idempotent: running it twice stores the same rows.
 * </ul>
 */
@Service
public class SyncService {

    private static final Logger log = LoggerFactory.getLogger(SyncService.class);

    /** GitHub logins: letters, digits and hyphens, max 39 characters. */
    private static final Pattern LOGIN = Pattern.compile("[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})");

    private static final int PRIOR_BATCH = 20;

    public record Result(String status, int ok, int failed) {}

    private final GitHubGraphQlClient github;
    private final CatalogDao dao;
    private final Clock clock;
    private final FirstMergeProperties.Sync props;
    private final ClaimDetector claims;
    private final HealthScorer scorer;
    private final Duration healthWindow;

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
        long run = dao.startRun(clock.instant());
        int ok = 0;
        int failed = 0;
        String status = "FAILED";
        String message = null;
        try {
            boolean stopped = false;
            for (SeedRepo seed : seeds) {
                try {
                    syncRepo(seed);
                    ok++;
                } catch (RateLimitLowException e) {
                    stopped = true;
                    message = e.getMessage();
                    log.warn("Stopping sync: {}", e.getMessage());
                    break;
                } catch (RuntimeException e) {
                    failed++;
                    log.warn("Sync failed for {}: {}: {}", seed.fullName(), e.getClass().getSimpleName(), e.getMessage());
                }
            }
            // The seed list is the source of truth: repos dropped from it stop being served.
            if (!stopped) {
                dao.deactivateReposNotIn(seeds.stream().map(SeedRepo::fullName).toList());
            }
            // OK: everything synced. PARTIAL: some repos failed, or the budget ran low and the
            // next run continues. FAILED: nothing synced and the budget was not the reason.
            if (!stopped && failed == 0) {
                status = "OK";
            } else if (!stopped && ok == 0) {
                status = "FAILED";
            } else {
                status = "PARTIAL";
            }
        } catch (RuntimeException e) {
            message = "Unexpected error: " + e.getClass().getSimpleName();
            log.error("Sync run aborted", e);
            throw e;
        } finally {
            int left = github.lastRemaining();
            dao.finishRun(run, status, ok, failed, left < 0 ? null : left, message);
            log.info("Sync {}: {} ok, {} failed, {} GraphQL points left", status, ok, failed, left);
        }
        return new Result(status, ok, failed);
    }

    void syncRepo(SeedRepo seed) {
        Instant now = clock.instant();

        // Repo metadata and open beginner issues (paged).
        Repo repo = null;
        List<Issue> issues = new ArrayList<>();
        String after = null;
        boolean allIssuesSeen = false;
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
                allIssuesSeen = true;
                break;
            }
            after = info.path("endCursor").asString();
        }
        if (repo.archived()) {
            // No PR can be opened in an archived repo: hide it and its issues.
            dao.replaceOpenIssues(repo.id(), List.of(), true);
            log.info("Skipped archived repo {}", seed.fullName());
            return;
        }
        // Only close issues we did not see when we saw all of them (page cap not hit).
        dao.replaceOpenIssues(repo.id(), issues, allIssuesSeen);

        // PR history since the last complete run, or the backfill window on the first run.
        var syncedUntil = dao.prsSyncedUntil(repo.id());
        boolean firstRun = syncedUntil.isEmpty();
        Instant cutoff = syncedUntil.orElse(now.minus(props.prBackfill()));
        Map<Integer, PullRequest> prs = new HashMap<>();
        Instant newest = null;
        boolean reachedCutoff = false;
        after = null;
        pages:
        for (int page = 0; page < props.maxPrPages(); page++) {
            JsonNode r = repository(Queries.REPO_PULL_REQUESTS, seed, after, false);
            for (JsonNode n : r.path("pullRequests").path("nodes")) {
                Instant updated = GitHubMapper.time(n, "updatedAt");
                if (updated != null && updated.isBefore(cutoff)) {
                    reachedCutoff = true;
                    break pages;
                }
                if (updated != null && (newest == null || updated.isAfter(newest))) {
                    newest = updated;
                }
                GitHubMapper.pullRequest(n, repo.id()).ifPresent(pr -> prs.put(pr.number(), pr));
            }
            JsonNode info = r.path("pullRequests").path("pageInfo");
            if (!info.path("hasNextPage").asBoolean()) {
                reachedCutoff = true;
                break;
            }
            after = info.path("endCursor").asString();
        }
        // Cursor rules:
        // - Incremental run that reached the old cursor: advance to the newest update seen.
        // - Incremental run stopped by the page cap: keep the old cursor, so the PRs between it
        //   and the last fetched page are fetched next time, never skipped.
        // - First run: advance even if capped. The cap only limits how deep the backfill goes
        //   (busy repos keep their newest few hundred PRs); there is no older cursor to protect.
        dao.upsertPullRequests(repo.id(), prs.values(), reachedCutoff || firstRun ? newest : null);

        checkPriorContributors(repo, now);
        dao.saveHealth(scorer.score(repo.id(), dao.pullRequests(repo.id()), dao.priorContributors(repo.id()), now));
        log.info("Synced {}: {} open beginner issues, {} PRs updated", seed.fullName(), issues.size(), prs.size());
    }

    /**
     * For outside authors not checked yet: did they merge a PR in this repo before their first
     * PR we have stored? Each author gets their own date, so gaps in stored history (page caps,
     * backfill limit) never turn a regular contributor into a "newcomer".
     */
    private void checkPriorContributors(Repo repo, Instant now) {
        Map<String, Instant> firstSeen = new LinkedHashMap<>();
        dao.uncheckedOutsideAuthors(repo.id(), now.minus(healthWindow)).forEach((author, first) -> {
            if (LOGIN.matcher(author).matches()) {
                firstSeen.put(author, first);
            }
        });
        List<String> authors = new ArrayList<>(firstSeen.keySet());
        for (int i = 0; i < authors.size(); i += PRIOR_BATCH) {
            List<String> batch = authors.subList(i, Math.min(i + PRIOR_BATCH, authors.size()));
            Map<String, String> before = new LinkedHashMap<>();
            batch.forEach(a -> before.put(a, firstSeen.get(a).toString().substring(0, 10)));
            JsonNode data = github.query(Queries.priorMerges(repo.fullName(), before), Map.of());
            Map<String, Boolean> results = new HashMap<>();
            for (int j = 0; j < batch.size(); j++) {
                JsonNode alias = data.path("a" + j);
                // A failed alias comes back null: leave that author unchecked for the next run.
                if (alias.isObject() && alias.has("issueCount")) {
                    results.put(batch.get(j), alias.get("issueCount").asInt() > 0);
                }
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
