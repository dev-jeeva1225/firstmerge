package dev.firstmerge.api.track;

import dev.firstmerge.api.auth.SessionUser;
import dev.firstmerge.api.github.GitHubException;
import dev.firstmerge.api.github.RateLimitLowException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * PR tracking (D23). A user may follow up to {@link #MAX_PER_USER} of their own PRs on repos
 * FirstMerge lists. GitHub is read with the app's token; the user's token is never involved.
 */
@Service
public class TrackService {

    private static final Logger log = LoggerFactory.getLogger(TrackService.class);

    static final int MAX_PER_USER = 10;
    /** A user can force a refresh this often; the track job refreshes open PRs on its own. */
    static final Duration MIN_REFRESH = Duration.ofMinutes(2);

    private final TrackedPrDao dao;
    private final PrFetcher github;
    private final JdbcClient jdbc;
    private final Clock clock;

    TrackService(TrackedPrDao dao, PrFetcher github, JdbcClient jdbc, Clock clock) {
        this.dao = dao;
        this.github = github;
        this.jdbc = jdbc;
        this.clock = clock;
    }

    public List<TrackedPr> list(SessionUser user) {
        return dao.forUser(user.githubId());
    }

    public TrackedPr add(SessionUser user, String url) {
        PrRef ref = PrRef.parse(url).orElseThrow(() -> new TrackException(
                HttpStatus.BAD_REQUEST, "Paste a pull request link like https://github.com/owner/repo/pull/123."));
        String repo = listedRepo(ref.repo());
        if (dao.forUser(user.githubId()).stream().noneMatch(p -> p.repo().equalsIgnoreCase(repo) && p.number() == ref.number())
                && dao.count(user.githubId()) >= MAX_PER_USER) {
            throw new TrackException(HttpStatus.CONFLICT,
                    "You are tracking " + MAX_PER_USER + " pull requests. Stop tracking one to add another.");
        }
        PrSnapshot pr = fetch(ref).orElseThrow(() -> new TrackException(
                HttpStatus.NOT_FOUND, "That pull request was not found on GitHub."));
        if (pr.author() == null || !pr.author().equalsIgnoreCase(user.login())) {
            throw new TrackException(HttpStatus.FORBIDDEN, "You can track only pull requests that you opened.");
        }
        long id = dao.save(user.githubId(), pr, clock.instant());
        return dao.find(user.githubId(), id).orElseThrow();
    }

    public TrackedPr refresh(SessionUser user, long id) {
        TrackedPr current = dao.find(user.githubId(), id)
                .orElseThrow(() -> new TrackException(HttpStatus.NOT_FOUND, "You are not tracking that pull request."));
        if (current.lastSyncedAt().plus(MIN_REFRESH).isAfter(clock.instant())) {
            return current; // just synced: nothing new to fetch
        }
        if (dao.inOptedOutRepo(id)) {
            return current; // the maintainers opted out: never fetched again (D28)
        }
        refreshRow(id);
        return dao.find(user.githubId(), id).orElseThrow();
    }

    public void stop(SessionUser user, long id) {
        if (!dao.delete(user.githubId(), id)) {
            throw new TrackException(HttpStatus.NOT_FOUND, "You are not tracking that pull request.");
        }
    }

    /** The track job: refreshes open PRs not synced in the last hour. Returns how many were refreshed. */
    public int refreshOpen(int limit) {
        int done = 0;
        for (long id : dao.staleOpen(clock.instant().minus(Duration.ofHours(1)), limit)) {
            try {
                refreshRow(id);
                done++;
            } catch (TrackException e) {
                if (e.status() == HttpStatus.SERVICE_UNAVAILABLE) {
                    log.warn("Track job stopped early: GitHub rate limit is low ({} refreshed)", done);
                    break; // every further call would fail the same way
                }
                log.info("Tracked PR {} skipped: {}", id, e.getMessage());
            }
        }
        return done;
    }

    private void refreshRow(long id) {
        PrRef ref = dao.ref(id).orElseThrow();
        long owner = dao.owner(id).orElseThrow();
        PrSnapshot pr = fetch(ref).orElseThrow(() -> new TrackException(
                HttpStatus.NOT_FOUND, "That pull request is no longer on GitHub."));
        dao.save(owner, pr, clock.instant());
    }

    private java.util.Optional<PrSnapshot> fetch(PrRef ref) {
        try {
            return github.fetch(ref);
        } catch (RateLimitLowException e) {
            throw new TrackException(HttpStatus.SERVICE_UNAVAILABLE, "GitHub is busy right now. Try again in an hour.");
        } catch (GitHubException e) {
            log.warn("GitHub read for a tracked PR failed: {}", e.getMessage());
            throw new TrackException(HttpStatus.BAD_GATEWAY, "GitHub did not answer. Try again in a minute.");
        }
    }

    /** The repo as FirstMerge lists it, or a refusal: tracking is for the curated repos. */
    private String listedRepo(String repo) {
        return jdbc.sql("""
                SELECT full_name FROM repo
                WHERE lower(full_name) = lower(:repo) AND active AND NOT opted_out
                """)
                .param("repo", repo)
                .query(String.class)
                .optional()
                .orElseThrow(() -> new TrackException(HttpStatus.BAD_REQUEST,
                        "FirstMerge tracks pull requests to the repos it lists. This repo is not one of them."));
    }
}
