package dev.firstmerge.api.sync;

import dev.firstmerge.api.catalog.CatalogDao;
import dev.firstmerge.api.config.FirstMergeProperties;
import java.nio.file.Path;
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
    private final CatalogDao dao;
    private final Path optOutFile;
    private int exitCode;

    SyncJob(SyncService sync, SeedRepos seeds, CatalogDao dao, FirstMergeProperties props) {
        this.sync = sync;
        this.seeds = seeds;
        this.dao = dao;
        this.optOutFile = Path.of(props.sync().optOutFile());
    }

    @Override
    public void run(ApplicationArguments args) {
        // Opt-outs first: an opted-out repo is hidden even if this run fails, and never fetched.
        OptOuts optOuts = OptOuts.load(optOutFile);
        int hidden = dao.markOptedOut(optOuts.repos(), optOuts.owners());
        var repos = optOuts.filter(seeds.load());
        log.info("Sync job starting for {} repos ({} opted out by maintainers)", repos.size(), hidden);
        var result = sync.syncAll(repos);
        exitCode = "FAILED".equals(result.status()) ? 1 : 0;
    }

    @Override
    public int getExitCode() {
        return exitCode;
    }
}
