package dev.firstmerge.api.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** The signed-in user. Anonymous callers get a 401 ProblemDetail from the security entry point. */
@RestController
class MeController {

    private static final Logger log = LoggerFactory.getLogger(MeController.class);

    private final UserDao users;

    MeController(UserDao users) {
        this.users = users;
    }

    record Me(String login, String name, String avatarUrl) {}

    @GetMapping("/api/me")
    Me me(@AuthenticationPrincipal SessionUser user) {
        return new Me(user.login(), user.name(), user.avatarUrl());
    }

    /**
     * "Delete my data" (D28): the account, tracked PRs, review explanations and every session.
     * The profile file disappears with the next export, which rebuilds the folder from scratch.
     * Needs the CSRF header like every other write.
     */
    @DeleteMapping("/api/me")
    ResponseEntity<Void> delete(
            @AuthenticationPrincipal SessionUser user, HttpServletRequest request, HttpServletResponse response) {
        // Delete first: if the database fails, the user keeps their session and can retry, instead
        // of being signed out with their data still there. The delete already removes this
        // session's row, so invalidating it afterwards only expires the cookie.
        users.delete(user.githubId());
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.invalidate();
        }
        SecurityContextHolder.clearContext();
        response.addCookie(SecurityConfig.hint(0));
        log.info("Deleted an account and its data");
        return ResponseEntity.noContent().build();
    }
}
