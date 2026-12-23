package dev.firstmerge.api.sync;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.ExitCodeGenerator;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Job mode: {@code java -jar api.jar --firstmerge.job=sync --spring.main.web-application-type=none}.
 * GitHub Actions runs this on a schedule against Neon, so syncing never uses Render hours
 * (DECISIONS D13). Exit code 0 for OK or PARTIAL, 1 for FAILED.
 */
@Component
@ConditionalOnProperty(name = "firstmerge.job", havingValue = "sync")
class SyncJob implements ApplicationRunner, ExitCodeGenerator {

    private static final Logger log = LoggerFactory.getLogger(SyncJob.class);

    private final SyncService sync;
    private final SeedRepos seeds;
    private int exitCode;

    SyncJob(SyncService sync, SeedRepos seeds) {
        this.sync = sync;
        this.seeds = seeds;
    }

    @Override
    public void run(ApplicationArguments args) {
        var repos = seeds.load();
        log.info("Sync job starting for {} repos", repos.size());
        var result = sync.syncAll(repos);
        exitCode = "FAILED".equals(result.status()) ? 1 : 0;
    }

    @Override
    public int getExitCode() {
        return exitCode;
    }
}
