package dev.firstmerge.api.profile;

import dev.firstmerge.api.profile.Profile.MergedPr;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class ProfileDao {

    private final JdbcClient jdbc;

    ProfileDao(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    boolean isPublic(long userId) {
        return jdbc.sql("SELECT profile_public FROM app_user WHERE github_id = :u")
                .param("u", userId)
                .query(Boolean.class)
                .optional()
                .orElse(false);
    }

    void setPublic(long userId, boolean value) {
        jdbc.sql("UPDATE app_user SET profile_public = :v WHERE github_id = :u")
                .param("v", value)
                .param("u", userId)
                .update();
    }

    /** The user's profile, public or not; empty if the user is unknown. */
    Optional<Profile> profile(long userId) {
        return jdbc.sql("SELECT github_id, login, name, avatar_url FROM app_user WHERE github_id = :u")
                .param("u", userId)
                .query((rs, n) -> build(rs, merged(rs.getLong("github_id"))))
                .optional();
    }

    /** Profiles of users who made theirs public and have at least one merged PR, for the export job. */
    public List<Profile> publicProfiles() {
        record User(long id, String login, String name, String avatarUrl) {}
        return jdbc.sql("""
                SELECT u.github_id, u.login, u.name, u.avatar_url FROM app_user u
                WHERE u.profile_public
                  AND EXISTS (SELECT 1 FROM tracked_pr p WHERE p.user_id = u.github_id AND p.state = 'MERGED')
                ORDER BY u.login
                """)
                .query((rs, n) -> new User(
                        rs.getLong("github_id"), rs.getString("login"), rs.getString("name"), rs.getString("avatar_url")))
                .list()
                .stream()
                .map(u -> {
                    List<MergedPr> merged = merged(u.id());
                    return new Profile(Profile.SCHEMA_VERSION, u.login(), u.name(), u.avatarUrl(), first(merged), merged);
                })
                .toList();
    }

    private List<MergedPr> merged(long userId) {
        return jdbc.sql("""
                SELECT repo, number, title, url, created_at, merged_at, additions, deletions, changed_files,
                       jsonb_array_length(reviews) AS reviews
                FROM tracked_pr WHERE user_id = :u AND state = 'MERGED' AND merged_at IS NOT NULL
                ORDER BY merged_at
                """)
                .param("u", userId)
                .query((rs, n) -> new MergedPr(
                        rs.getString("repo"),
                        rs.getInt("number"),
                        rs.getString("title"),
                        rs.getString("url"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("merged_at").toInstant(),
                        rs.getInt("additions"),
                        rs.getInt("deletions"),
                        rs.getInt("changed_files"),
                        rs.getInt("reviews")))
                .list();
    }

    private static Profile build(ResultSet rs, List<MergedPr> merged) throws SQLException {
        return new Profile(
                Profile.SCHEMA_VERSION,
                rs.getString("login"),
                rs.getString("name"),
                rs.getString("avatar_url"),
                first(merged),
                merged);
    }

    private static Instant first(List<MergedPr> merged) {
        return merged.isEmpty() ? null : merged.getFirst().mergedAt();
    }
}
