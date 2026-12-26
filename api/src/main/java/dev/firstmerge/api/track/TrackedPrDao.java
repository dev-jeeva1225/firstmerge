package dev.firstmerge.api.track;

import dev.firstmerge.api.track.TrackedPr.Explanation;
import dev.firstmerge.api.track.TrackedPr.Review;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Repository
class TrackedPrDao {

    private static final Logger log = LoggerFactory.getLogger(TrackedPrDao.class);
    private static final TypeReference<List<Review>> REVIEWS = new TypeReference<>() {};
    private static final String COLUMNS = """
            id, repo, number, title, url, state, draft, review_decision, checks, issue_number, additions,
            deletions, changed_files, created_at, merged_at, closed_at, merged_by, reviews, last_synced_at
            """;

    private final JdbcClient jdbc;
    private final JsonMapper json;

    TrackedPrDao(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    List<TrackedPr> forUser(long userId) {
        return withExplanations(jdbc.sql("SELECT " + COLUMNS + " FROM tracked_pr WHERE user_id = :u ORDER BY added_at DESC")
                .param("u", userId)
                .query(this::row)
                .list());
    }

    Optional<TrackedPr> find(long userId, long id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM tracked_pr WHERE user_id = :u AND id = :id")
                .param("u", userId)
                .param("id", id)
                .query(this::row)
                .optional()
                .map(pr -> withExplanations(List.of(pr)).getFirst());
    }

    /**
     * Adds each review's stored explanation (D24). One that does not parse is left out and logged, so a bad row never
     * breaks the Merge screen.
     */
    private List<TrackedPr> withExplanations(List<TrackedPr> prs) {
        if (prs.isEmpty()) {
            return prs;
        }
        Map<Long, Map<String, Explanation>> found = new HashMap<>();
        jdbc.sql("""
                SELECT tracked_pr_id, review_url, explanation FROM review_explanation
                WHERE tracked_pr_id IN (:ids) AND status = 'ok'
                """)
                .param("ids", prs.stream().map(TrackedPr::id).toList())
                .query(rs -> {
                    try {
                        Explanation e = json.readValue(rs.getString("explanation"), Explanation.class);
                        found.computeIfAbsent(rs.getLong("tracked_pr_id"), k -> new HashMap<>())
                                .put(rs.getString("review_url"), e);
                    } catch (JacksonException e) {
                        log.warn("Skipped an unreadable review explanation for tracked PR {}", rs.getLong("tracked_pr_id"));
                    }
                });
        return prs.stream()
                .map(pr -> {
                    Map<String, Explanation> mine = found.getOrDefault(pr.id(), Map.of());
                    return mine.isEmpty()
                            ? pr
                            : pr.withReviews(pr.reviews().stream()
                                    .map(r -> r.withExplanation(mine.get(r.url())))
                                    .toList());
                })
                .toList();
    }

    int count(long userId) {
        return jdbc.sql("SELECT count(*) FROM tracked_pr WHERE user_id = :u").param("u", userId).query(Integer.class).single();
    }

    /**
     * Open PRs not refreshed since {@code before}, oldest first, for the track job. Repos whose
     * maintainers opted out are never fetched again (D28), so their PRs are skipped.
     */
    List<Long> staleOpen(Instant before, int limit) {
        return jdbc.sql("""
                SELECT t.id FROM tracked_pr t
                WHERE t.state = 'OPEN' AND t.last_synced_at < :before
                  AND NOT EXISTS (SELECT 1 FROM repo r WHERE lower(r.full_name) = lower(t.repo) AND r.opted_out)
                ORDER BY t.last_synced_at LIMIT :limit
                """)
                .param("before", at(before))
                .param("limit", limit)
                .query(Long.class)
                .list();
    }

    /** True when the PR's repo is on the maintainers' opt-out list (D28). */
    boolean inOptedOutRepo(long id) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM tracked_pr t JOIN repo r ON lower(r.full_name) = lower(t.repo)
                               WHERE t.id = :id AND r.opted_out)
                """)
                .param("id", id)
                .query(Boolean.class)
                .single();
    }

    Optional<Long> owner(long id) {
        return jdbc.sql("SELECT user_id FROM tracked_pr WHERE id = :id").param("id", id).query(Long.class).optional();
    }

    Optional<PrRef> ref(long id) {
        return jdbc.sql("SELECT repo, number FROM tracked_pr WHERE id = :id")
                .param("id", id)
                .query((rs, n) -> {
                    String[] parts = rs.getString("repo").split("/", 2);
                    return new PrRef(parts[0], parts[1], rs.getInt("number"));
                })
                .optional();
    }

    /** Inserts or refreshes the user's row for this PR and returns its id. */
    long save(long userId, PrSnapshot pr, Instant now) {
        return jdbc.sql("""
                INSERT INTO tracked_pr (user_id, repo, number, title, url, state, draft, review_decision, checks,
                    issue_number, additions, deletions, changed_files, created_at, merged_at, closed_at, merged_by,
                    reviews, added_at, last_synced_at)
                VALUES (:u, :repo, :number, :title, :url, :state, :draft, :decision, :checks, :issue, :add, :del,
                    :files, :created, :merged, :closed, :mergedBy, CAST(:reviews AS jsonb), :now, :now)
                ON CONFLICT (user_id, repo, number) DO UPDATE SET
                    title = EXCLUDED.title, url = EXCLUDED.url, state = EXCLUDED.state, draft = EXCLUDED.draft,
                    review_decision = EXCLUDED.review_decision, checks = EXCLUDED.checks,
                    issue_number = EXCLUDED.issue_number, additions = EXCLUDED.additions,
                    deletions = EXCLUDED.deletions, changed_files = EXCLUDED.changed_files,
                    merged_at = EXCLUDED.merged_at, closed_at = EXCLUDED.closed_at, merged_by = EXCLUDED.merged_by,
                    reviews = EXCLUDED.reviews, last_synced_at = EXCLUDED.last_synced_at
                RETURNING id
                """)
                .param("u", userId)
                .param("repo", pr.repo())
                .param("number", pr.number())
                .param("title", pr.title())
                .param("url", pr.url())
                .param("state", pr.state())
                .param("draft", pr.draft())
                .param("decision", pr.reviewDecision())
                .param("checks", pr.checks())
                .param("issue", pr.issueNumber())
                .param("add", pr.additions())
                .param("del", pr.deletions())
                .param("files", pr.changedFiles())
                .param("created", at(pr.createdAt()))
                .param("merged", at(pr.mergedAt()))
                .param("closed", at(pr.closedAt()))
                .param("mergedBy", pr.mergedBy())
                .param("reviews", json.writeValueAsString(pr.reviews()))
                .param("now", at(now))
                .query(Long.class)
                .single();
    }

    boolean delete(long userId, long id) {
        return jdbc.sql("DELETE FROM tracked_pr WHERE user_id = :u AND id = :id").param("u", userId).param("id", id).update()
                == 1;
    }

    private TrackedPr row(ResultSet rs, int n) throws SQLException {
        return new TrackedPr(
                rs.getLong("id"),
                rs.getString("repo"),
                rs.getInt("number"),
                rs.getString("title"),
                rs.getString("url"),
                rs.getString("state"),
                rs.getBoolean("draft"),
                rs.getString("review_decision"),
                rs.getString("checks"),
                rs.getObject("issue_number", Integer.class),
                rs.getInt("additions"),
                rs.getInt("deletions"),
                rs.getInt("changed_files"),
                instant(rs, "created_at"),
                instant(rs, "merged_at"),
                instant(rs, "closed_at"),
                rs.getString("merged_by"),
                json.readValue(rs.getString("reviews"), REVIEWS),
                instant(rs, "last_synced_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp t = rs.getTimestamp(column);
        return t == null ? null : t.toInstant();
    }

    private static OffsetDateTime at(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }
}
