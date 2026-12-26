package dev.firstmerge.api.auth;

import java.io.Serial;
import java.io.Serializable;
import org.springframework.security.core.AuthenticatedPrincipal;

/**
 * Who is signed in. This is the only thing a session holds: no OAuth token, no email.
 * It is stored (serialized) in {@code spring_session_attributes}, so keep it small and stable.
 */
public record SessionUser(long githubId, String login, String name, String avatarUrl)
        implements Serializable, AuthenticatedPrincipal {
    @Serial
    private static final long serialVersionUID = 1L;

    /**
     * The name Spring Session indexes the session under ({@code spring_session.principal_name},
     * at most 100 characters). Without it Spring used {@code toString()}, which holds the whole
     * profile: a long name or avatar URL failed sign-in, and the name changed with the profile, so
     * "delete my data" could not find every session of a user (D28).
     */
    @Override
    public String getName() {
        return principalName(githubId);
    }

    public static String principalName(long githubId) {
        return "github:" + githubId;
    }
}
