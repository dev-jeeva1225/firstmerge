package dev.firstmerge.api.catalog;

import dev.firstmerge.api.catalog.Records.Health;
import dev.firstmerge.api.catalog.Records.Issue;
import dev.firstmerge.api.catalog.Records.PullRequest;
import dev.firstmerge.api.catalog.Records.Repo;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** All catalogue SQL in one place. Explicit SQL, named parameters only. */
@Repository
public class CatalogDao {

    private final JdbcClient jdbc;
    private final NamedParameterJdbcTemplate batch;

    public CatalogDao(JdbcClient jdbc, NamedParameterJdbcTemplate batch) {
        this.jdbc = jdbc;
        this.batch = batch;
    }

    // ---------- writes (sync job) ----------

    public void upsertRepo(Repo repo) {
        jdbc.sql("""
                INSERT INTO repo (id, full_name, stack, description, stars, default_branch,
                                  has_contributing, last_activity_at, active, synced_at)
                VALUES (:id, :fullName, :stack, :description, :stars, :defaultBranch,
                        :hasContributing, :lastActivityAt, :active, now())
                ON CONFLICT (id) DO UPDATE SET
                    full_name = EXCLUDED.full_name,
                    stack = EXCLUDED.stack,
                    description = EXCLUDED.description,
                    stars = EXCLUDED.stars,
                    default_branch = EXCLUDED.default_branch,
                    has_contributing = EXCLUDED.has_contributing,
                    last_activity_at = EXCLUDED.last_activity_at,
                    active = EXCLUDED.active,
                    synced_at = now()
                """)
                .param("id", repo.id())
                .param("fullName", repo.fullName())
                .param("stack", repo.stack().toArray(String[]::new))
                .param("description", repo.description())
                .param("stars", repo.stars())
                .param("defaultBranch", repo.defaultBranch())
                .param("hasContributing", repo.hasContributing())
                .param("lastActivityAt", ts(repo.lastActivityAt()))
                .param("active", !repo.archived())
                .update();
    }

    /**
     * Sets {@code opted_out} on every repo from the maintainers' opt-out list, and clears it on the
     * rest, so taking a repo off the list brings it back (D28). Returns how many are opted out.
     */
    public int markOptedOut(java.util.Set<String> repos, java.util.Set<String> owners) {
        jdbc.sql("""
                UPDATE repo SET opted_out = (lower(full_name) = ANY(:repos)
                                             OR lower(split_part(full_name, '/', 1)) = ANY(:owners))
                """)
                .param("repos", repos.toArray(String[]::new))
                .param("owners", owners.toArray(String[]::new))
                .update();
        return jdbc.sql("SELECT count(*) FROM repo WHERE opted_out").query(Integer.class).single();
    }

    /** Marks repos that are no longer in the curated list as inactive. */
    public void deactivateReposNotIn(List<String> fullNames) {
        jdbc.sql("UPDATE repo SET active = FALSE WHERE active AND NOT (full_name = ANY(:names))")
                .param("names", fullNames.toArray(String[]::new))
                .update();
    }

    /**
     * Upserts the open beginner issues. With {@code closeMissing}, the repo's other stored open
     * issues are closed; pass false when the page cap stopped the fetch before the last page.
     */
    @Transactional
    public void replaceOpenIssues(long repoId, Collection<Issue> issues, boolean closeMissing) {
        var rows = issues.stream().map(issue -> new MapSqlParameterSource()
                .addValue("id", issue.id())
                .addValue("repoId", repoId)
                .addValue("number", issue.number())
                .addValue("title", issue.title())
                .addValue("body", issue.bodyExcerpt())
                .addValue("labels", issue.labels().toArray(String[]::new))
                .addValue("assignee", issue.assignee())
                .addValue("claimed", issue.claim().claimed())
                .addValue("claimedBy", issue.claim().by())
                .addValue("evidence", issue.claim().evidence())
                .addValue("comments", issue.commentCount())
                .addValue("createdAt", ts(issue.createdAt()))
                .addValue("updatedAt", ts(issue.updatedAt())))
                .toArray(MapSqlParameterSource[]::new);
        batch.batchUpdate("""
                INSERT INTO issue (id, repo_id, number, title, body_excerpt, labels, state, assignee,
                                       claimed, claimed_by, claim_evidence, comment_count, created_at, updated_at)
                    VALUES (:id, :repoId, :number, :title, :body, :labels, 'OPEN', :assignee,
                            :claimed, :claimedBy, :evidence, :comments, :createdAt, :updatedAt)
                    ON CONFLICT (id) DO UPDATE SET
                        title = EXCLUDED.title,
                        body_excerpt = EXCLUDED.body_excerpt,
                        labels = EXCLUDED.labels,
                        state = 'OPEN',
                        assignee = EXCLUDED.assignee,
                        claimed = EXCLUDED.claimed,
                        claimed_by = EXCLUDED.claimed_by,
                        claim_evidence = EXCLUDED.claim_evidence,
                        comment_count = EXCLUDED.comment_count,
                        updated_at = EXCLUDED.updated_at
                    """, rows);
        if (!closeMissing) {
            return;
        }
        Long[] keep = issues.stream().map(Issue::id).toArray(Long[]::new);
        jdbc.sql("""
                UPDATE issue SET state = 'CLOSED'
                WHERE repo_id = :repoId AND state = 'OPEN' AND NOT (id = ANY(:keep))
                """)
                .param("repoId", repoId)
                .param("keep", keep)
                .update();
    }

    @Transactional
    public void upsertPullRequests(long repoId, Collection<PullRequest> prs, Instant syncedUntil) {
        var rows = prs.stream().map(pr -> new MapSqlParameterSource()
                .addValue("repoId", repoId)
                .addValue("number", pr.number())
                .addValue("author", pr.author())
                .addValue("insider", pr.authorIsInsider())
                .addValue("createdAt", ts(pr.createdAt()))
                .addValue("mergedAt", ts(pr.mergedAt()))
                .addValue("closedAt", ts(pr.closedAt()))
                .addValue("reply", ts(pr.firstMaintainerReplyAt())))
                .toArray(MapSqlParameterSource[]::new);
        batch.batchUpdate("""
                    INSERT INTO pr_history (repo_id, number, author, author_is_insider, created_at,
                                            merged_at, closed_at, first_maintainer_reply_at)
                    VALUES (:repoId, :number, :author, :insider, :createdAt, :mergedAt, :closedAt, :reply)
                    ON CONFLICT (repo_id, number) DO UPDATE SET
                        author_is_insider = EXCLUDED.author_is_insider,
                        merged_at = EXCLUDED.merged_at,
                        closed_at = EXCLUDED.closed_at,
                        first_maintainer_reply_at = COALESCE(pr_history.first_maintainer_reply_at,
                                                             EXCLUDED.first_maintainer_reply_at)
                    """, rows);
        if (syncedUntil != null) {
            jdbc.sql("""
                    UPDATE repo SET prs_synced_until = GREATEST(COALESCE(prs_synced_until, :until), :until)
                    WHERE id = :repoId
                    """)
                    .param("until", ts(syncedUntil))
                    .param("repoId", repoId)
                    .update();
        }
    }

    public void saveHealth(Health h) {
        jdbc.sql("""
                INSERT INTO repo_health (repo_id, median_first_reply_h, newcomer_merge_rate, newcomer_pr_count,
                                         outside_pr_count, score, computed_at)
                VALUES (:repoId, :reply, :rate, :newcomers, :outside, :score, :computedAt)
                ON CONFLICT (repo_id) DO UPDATE SET
                    median_first_reply_h = EXCLUDED.median_first_reply_h,
                    newcomer_merge_rate = EXCLUDED.newcomer_merge_rate,
                    newcomer_pr_count = EXCLUDED.newcomer_pr_count,
                    outside_pr_count = EXCLUDED.outside_pr_count,
                    score = EXCLUDED.score,
                    computed_at = EXCLUDED.computed_at
                """)
                .param("repoId", h.repoId())
                .param("reply", h.medianFirstReplyHours())
                .param("rate", h.newcomerMergeRate())
                .param("newcomers", h.newcomerPrCount())
                .param("outside", h.outsidePrCount())
                .param("score", h.score())
                .param("computedAt", ts(h.computedAt()))
                .update();
        jdbc.sql("UPDATE repo SET closed_to_outsiders = :closed WHERE id = :repoId")
                .param("closed", h.closedToOutsiders())
                .param("repoId", h.repoId())
                .update();
    }

    public long startRun(Instant startedAt) {
        return jdbc.sql("INSERT INTO sync_run (started_at, status) VALUES (:at, 'RUNNING') RETURNING id")
                .param("at", ts(startedAt))
                .query(Long.class)
                .single();
    }

    public void finishRun(long id, String status, int ok, int failed, Integer rateLeft, String message) {
        jdbc.sql("""
                UPDATE sync_run SET finished_at = now(), status = :status, repos_ok = :ok,
                       repos_failed = :failed, rate_limit_left = :rate, message = :message
                WHERE id = :id
                """)
                .param("status", status)
                .param("ok", ok)
                .param("failed", failed)
                .param("rate", rateLeft)
                .param("message", message)
                .param("id", id)
                .update();
    }

    public void savePriorContributors(long repoId, java.util.Map<String, Boolean> results, Instant checkedAt) {
        var rows = results.entrySet().stream().map(e -> new MapSqlParameterSource()
                .addValue("repoId", repoId)
                .addValue("author", e.getKey())
                .addValue("prior", e.getValue())
                .addValue("at", ts(checkedAt)))
                .toArray(MapSqlParameterSource[]::new);
        batch.batchUpdate("""
                INSERT INTO prior_contributor (repo_id, author, has_prior_merge, checked_at)
                VALUES (:repoId, :author, :prior, :at)
                ON CONFLICT (repo_id, author) DO UPDATE SET
                    has_prior_merge = EXCLUDED.has_prior_merge, checked_at = EXCLUDED.checked_at
                """, rows);
    }

    // ---------- reads ----------

    public Optional<Instant> prsSyncedUntil(long repoId) {
        return jdbc.sql("SELECT prs_synced_until FROM repo WHERE id = :id")
                .param("id", repoId)
                .query((rs, i) -> instant(rs, "prs_synced_until"))
                .optional();
    }

    /**
     * Outside authors with a PR since {@code since} whose earlier history was never checked,
     * each with the creation time of their first PR we have stored.
     */
    public java.util.Map<String, Instant> uncheckedOutsideAuthors(long repoId, Instant since) {
        var result = new java.util.LinkedHashMap<String, Instant>();
        jdbc.sql("""
                SELECT p.author, min(p.created_at) AS first_pr
                FROM pr_history p
                WHERE p.repo_id = :repoId AND NOT p.author_is_insider
                  AND NOT EXISTS (SELECT 1 FROM prior_contributor c
                                  WHERE c.repo_id = p.repo_id AND c.author = p.author)
                GROUP BY p.author
                HAVING max(p.created_at) >= :since
                ORDER BY p.author
                """)
                .param("repoId", repoId)
                .param("since", ts(since))
                .query((rs, i) -> java.util.Map.entry(rs.getString("author"), instant(rs, "first_pr")))
                .list()
                .forEach(e -> result.put(e.getKey(), e.getValue()));
        return result;
    }

    public java.util.Set<String> priorContributors(long repoId) {
        return new java.util.HashSet<>(jdbc.sql(
                        "SELECT author FROM prior_contributor WHERE repo_id = :repoId AND has_prior_merge")
                .param("repoId", repoId)
                .query(String.class)
                .list());
    }

    public List<PullRequest> pullRequests(long repoId) {
        return jdbc.sql("""
                SELECT repo_id, number, author, author_is_insider, created_at, merged_at, closed_at,
                       first_maintainer_reply_at
                FROM pr_history WHERE repo_id = :repoId
                """)
                .param("repoId", repoId)
                .query((rs, i) -> new PullRequest(
                        rs.getLong("repo_id"),
                        rs.getInt("number"),
                        rs.getString("author"),
                        rs.getBoolean("author_is_insider"),
                        instant(rs, "created_at"),
                        null,
                        instant(rs, "merged_at"),
                        instant(rs, "closed_at"),
                        instant(rs, "first_maintainer_reply_at")))
                .list();
    }

    public record RepoRow(
            String fullName,
            List<String> stack,
            String description,
            int stars,
            Double medianFirstReplyHours,
            Double newcomerMergeRate,
            int newcomerPrCount,
            Double score,
            int openIssues) {}

    public List<RepoRow> listRepos() {
        return jdbc.sql("""
                SELECT r.full_name, r.stack, r.description, r.stars,
                       h.median_first_reply_h, h.newcomer_merge_rate, COALESCE(h.newcomer_pr_count, 0) AS newcomers,
                       h.score,
                       (SELECT count(*) FROM issue i
                        WHERE i.repo_id = r.id AND i.state = 'OPEN' AND NOT i.claimed) AS open_issues
                FROM repo r
                LEFT JOIN repo_health h ON h.repo_id = r.id
                WHERE r.active AND NOT r.opted_out AND NOT r.closed_to_outsiders
                ORDER BY h.score DESC NULLS LAST, r.stars DESC
                """)
                .query((rs, i) -> new RepoRow(
                        rs.getString("full_name"),
                        strings(rs.getArray("stack")),
                        rs.getString("description"),
                        rs.getInt("stars"),
                        nullableDouble(rs, "median_first_reply_h"),
                        nullableDouble(rs, "newcomer_merge_rate"),
                        rs.getInt("newcomers"),
                        nullableDouble(rs, "score"),
                        rs.getInt("open_issues")))
                .list();
    }

    public record IssueRow(
            String repo,
            List<String> stack,
            int number,
            String title,
            List<String> labels,
            int commentCount,
            Instant createdAt,
            Instant updatedAt,
            Double repoScore,
            Double medianFirstReplyHours) {}

    /** Open, unclaimed issues from welcoming repos, best repos first. Stack filter is optional. */
    public List<IssueRow> listIssues(String stack, int limit) {
        return jdbc.sql("""
                SELECT r.full_name, r.stack, i.number, i.title, i.labels, i.comment_count,
                       i.created_at, i.updated_at, h.score, h.median_first_reply_h
                FROM issue i
                JOIN repo r ON r.id = i.repo_id
                LEFT JOIN repo_health h ON h.repo_id = r.id
                WHERE i.state = 'OPEN' AND NOT i.claimed
                  AND r.active AND NOT r.opted_out AND NOT r.closed_to_outsiders
                  AND (CAST(:stack AS TEXT) IS NULL OR :stack = ANY(r.stack))
                ORDER BY h.score DESC NULLS LAST, i.updated_at DESC
                LIMIT :limit
                """)
                .param("stack", stack)
                .param("limit", limit)
                .query((rs, i) -> new IssueRow(
                        rs.getString("full_name"),
                        strings(rs.getArray("stack")),
                        rs.getInt("number"),
                        rs.getString("title"),
                        strings(rs.getArray("labels")),
                        rs.getInt("comment_count"),
                        instant(rs, "created_at"),
                        instant(rs, "updated_at"),
                        nullableDouble(rs, "score"),
                        nullableDouble(rs, "median_first_reply_h")))
                .list();
    }

    // ---------- helpers ----------

    private static OffsetDateTime ts(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static Double nullableDouble(ResultSet rs, String column) throws SQLException {
        double value = rs.getDouble(column);
        return rs.wasNull() ? null : value;
    }

    private static List<String> strings(Array array) throws SQLException {
        return array == null ? List.of() : Arrays.asList((String[]) array.getArray());
    }

    // ---- Static export (DECISIONS D11) ----

    public record ExportIssue(
            int number,
            String title,
            List<String> labels,
            int commentCount,
            boolean claimed,
            Instant createdAt,
            Instant updatedAt) {}

    public record ExportRepo(
            String fullName,
            List<String> stack,
            String description,
            int stars,
            boolean closedToOutsiders,
            Double medianFirstReplyHours,
            Double newcomerMergeRate,
            int newcomerPrCount,
            Double score,
            Instant lastActivityAt,
            List<ExportIssue> issues) {}

    /**
     * Every active repo with its open beginner issues, claimed ones included and flagged, so the
     * UI can show why they are not suggested. Repos closed to outsiders are kept (shown dimmed)
     * but carry no issues. No logins of claimers are exported.
     */
    public List<ExportRepo> exportCatalog() {
        var issuesByRepo = new java.util.HashMap<Long, List<ExportIssue>>();
        jdbc.sql("""
                SELECT repo_id, number, title, labels, comment_count, claimed, created_at, updated_at
                FROM issue WHERE state = 'OPEN'
                ORDER BY claimed, updated_at DESC
                """)
                .query((rs, i) -> java.util.Map.entry(rs.getLong("repo_id"), new ExportIssue(
                        rs.getInt("number"),
                        rs.getString("title"),
                        strings(rs.getArray("labels")),
                        rs.getInt("comment_count"),
                        rs.getBoolean("claimed"),
                        instant(rs, "created_at"),
                        instant(rs, "updated_at"))))
                .list()
                .forEach(e -> issuesByRepo.computeIfAbsent(e.getKey(), k -> new java.util.ArrayList<>()).add(e.getValue()));
        return jdbc.sql("""
                SELECT r.id, r.full_name, r.stack, r.description, r.stars, r.closed_to_outsiders,
                       r.last_activity_at, h.median_first_reply_h, h.newcomer_merge_rate,
                       COALESCE(h.newcomer_pr_count, 0) AS newcomers, h.score
                FROM repo r
                LEFT JOIN repo_health h ON h.repo_id = r.id
                WHERE r.active AND NOT r.opted_out
                ORDER BY r.full_name
                """)
                .query((rs, i) -> {
                    boolean closed = rs.getBoolean("closed_to_outsiders");
                    return new ExportRepo(
                            rs.getString("full_name"),
                            strings(rs.getArray("stack")),
                            rs.getString("description"),
                            rs.getInt("stars"),
                            closed,
                            nullableDouble(rs, "median_first_reply_h"),
                            nullableDouble(rs, "newcomer_merge_rate"),
                            rs.getInt("newcomers"),
                            nullableDouble(rs, "score"),
                            instant(rs, "last_activity_at"),
                            closed ? List.of() : issuesByRepo.getOrDefault(rs.getLong("id"), List.of()));
                })
                .list();
    }
}
