package dev.firstmerge.api.auth;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** The signed-in user. Anonymous callers get a 401 ProblemDetail from the security entry point. */
@RestController
class MeController {

    record Me(String login, String name, String avatarUrl) {}

    @GetMapping("/api/me")
    Me me(@AuthenticationPrincipal SessionUser user) {
        return new Me(user.login(), user.name(), user.avatarUrl());
    }
}
