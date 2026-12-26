package dev.firstmerge.api.auth;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class UserDao {

    private final JdbcClient jdbc;
    private final Clock clock;

    UserDao(JdbcClient jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /** Creates the user on first login; afterwards refreshes the public profile (logins can change). */
    public void upsert(SessionUser user) {
        OffsetDateTime now = OffsetDateTime.now(clock);
        jdbc.sql("""
                INSERT INTO app_user (github_id, login, name, avatar_url, created_at, last_login_at)
                VALUES (:id, :login, :name, :avatar, :now, :now)
                ON CONFLICT (github_id) DO UPDATE
                SET login = EXCLUDED.login, name = EXCLUDED.name, avatar_url = EXCLUDED.avatar_url,
                    last_login_at = EXCLUDED.last_login_at
                """)
                .param("id", user.githubId())
                .param("login", user.login())
                .param("name", user.name())
                .param("avatar", user.avatarUrl())
                .param("now", now)
                .update();
    }

    /**
     * Deletes the user and everything under them (D28): tracked PRs and their review explanations
     * go by foreign-key cascade, and every session of the user, on any device, is removed.
     */
    @Transactional
    public void delete(long githubId) {
        jdbc.sql("DELETE FROM spring_session WHERE principal_name = :principal")
                .param("principal", SessionUser.principalName(githubId))
                .update();
        jdbc.sql("DELETE FROM app_user WHERE github_id = :id").param("id", githubId).update();
    }

    public Optional<SessionUser> find(long githubId) {
        return jdbc.sql("SELECT github_id, login, name, avatar_url FROM app_user WHERE github_id = :id")
                .param("id", githubId)
                .query((rs, n) -> new SessionUser(
                        rs.getLong("github_id"), rs.getString("login"), rs.getString("name"), rs.getString("avatar_url")))
                .optional();
    }
}
