package dev.firstmerge.api.profile;

import dev.firstmerge.api.auth.SessionUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * The signed-in user's own profile (D25): a preview whether or not it is public, and the switch. Visitors never call
 * this; they read the static file the export job writes for public profiles.
 */
@RestController
class ProfileController {

    record MyProfile(boolean isPublic, Profile profile) {}

    record Visibility(@NotNull Boolean isPublic) {}

    private final ProfileDao dao;

    ProfileController(ProfileDao dao) {
        this.dao = dao;
    }

    @GetMapping("/api/me/profile")
    MyProfile mine(@AuthenticationPrincipal SessionUser user) {
        return current(user);
    }

    @PutMapping("/api/me/profile")
    MyProfile setVisibility(@AuthenticationPrincipal SessionUser user, @Valid @RequestBody Visibility body) {
        dao.setPublic(user.githubId(), body.isPublic());
        return current(user);
    }

    private MyProfile current(SessionUser user) {
        Profile profile = dao.profile(user.githubId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No profile for this account."));
        return new MyProfile(dao.isPublic(user.githubId()), profile);
    }
}
