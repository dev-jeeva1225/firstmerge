package dev.firstmerge.api.auth;

import java.io.Serial;
import java.io.Serializable;

/**
 * Who is signed in. This is the only thing a session holds: no OAuth token, no email.
 * It is stored (serialized) in {@code spring_session_attributes}, so keep it small and stable.
 */
public record SessionUser(long githubId, String login, String name, String avatarUrl) implements Serializable {
    @Serial
    private static final long serialVersionUID = 1L;
}
