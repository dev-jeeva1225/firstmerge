package dev.firstmerge.api.track;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Job mode: {@code --firstmerge.job=track}. Runs in the Actions cron after the sync, so tracked
 * PRs stay fresh without any user waking the API (D23).
 */
@Component
@ConditionalOnProperty(name = "firstmerge.job", havingValue = "track")
class TrackJob implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(TrackJob.class);
    static final int MAX_PER_RUN = 500;

    private final TrackService track;

    TrackJob(TrackService track) {
        this.track = track;
    }

    @Override
    public void run(ApplicationArguments args) {
        log.info("Track job refreshed {} open pull requests", track.refreshOpen(MAX_PER_RUN));
    }
}
