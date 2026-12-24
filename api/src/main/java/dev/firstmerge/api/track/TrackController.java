package dev.firstmerge.api.track;

import dev.firstmerge.api.auth.SessionUser;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The signed-in user's tracked PRs. {@code /api/me/**} requires a session (SecurityConfig). */
@RestController
@RequestMapping("/api/me/prs")
@Validated
class TrackController {

    record AddRequest(@NotBlank @Size(max = 300) String url) {}

    private final TrackService track;

    TrackController(TrackService track) {
        this.track = track;
    }

    @GetMapping
    List<TrackedPr> list(@AuthenticationPrincipal SessionUser user) {
        return track.list(user);
    }

    @PostMapping
    ResponseEntity<TrackedPr> add(@AuthenticationPrincipal SessionUser user, @RequestBody @jakarta.validation.Valid AddRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(track.add(user, request == null ? null : request.url()));
    }

    @PostMapping("/{id}/refresh")
    TrackedPr refresh(@AuthenticationPrincipal SessionUser user, @PathVariable long id) {
        return track.refresh(user, id);
    }

    @DeleteMapping("/{id}")
    ResponseEntity<Void> stop(@AuthenticationPrincipal SessionUser user, @PathVariable long id) {
        track.stop(user, id);
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler(TrackException.class)
    ProblemDetail refused(TrackException e) {
        return ProblemDetail.forStatusAndDetail(e.status(), e.getMessage());
    }
}
