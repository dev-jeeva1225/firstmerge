package dev.firstmerge.api.catalog;

import dev.firstmerge.api.profile.Profile;
import dev.firstmerge.api.profile.ProfileDao;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Clock;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * Job mode: {@code --firstmerge.job=export}. Writes {@code catalog.json} for the static read path
 * (DECISIONS D11): anonymous visitors read this file from the CDN and never wake the API.
 * The file is written to a temp file first and moved into place, so a reader never sees half of it.
 *
 * <p>It also writes {@code profiles/<login>.json} for each user who made their profile public and has a merged PR
 * (D25). The folder is rebuilt from scratch each run, so a profile switched off disappears with the next export.
 */
@Component
@ConditionalOnProperty(name = "firstmerge.job", havingValue = "export")
public class ExportJob implements ApplicationRunner {

    /** Bump when the shape changes in a way old clients cannot read. */
    static final int SCHEMA_VERSION = 1;

    private static final Logger log = LoggerFactory.getLogger(ExportJob.class);

    record Catalog(int schemaVersion, Instant generatedAt, List<CatalogDao.ExportRepo> repos) {}

    /** A GitHub login; anything else is never used as a file name. */
    private static final Pattern LOGIN = Pattern.compile("[A-Za-z0-9-]{1,39}");

    private final CatalogDao dao;
    private final ProfileDao profiles;
    private final JsonMapper json;
    private final Clock clock;
    private final Path dir;

    public ExportJob(
            CatalogDao dao,
            ProfileDao profiles,
            JsonMapper json,
            Clock clock,
            @Value("${firstmerge.export.dir}") Path dir) {
        this.dao = dao;
        this.profiles = profiles;
        this.json = json;
        this.clock = clock;
        this.dir = dir;
    }

    @Override
    public void run(ApplicationArguments args) {
        var catalog = new Catalog(SCHEMA_VERSION, clock.instant(), dao.exportCatalog());
        // An empty catalogue means a broken database or sync, never a real state (60 curated
        // repos). Failing keeps the last good files live: the workflow publishes nothing (D29).
        if (catalog.repos().isEmpty()) {
            throw new IllegalStateException("Refusing to export an empty catalogue; the last good one stays live");
        }
        // A sibling temp file with default permissions (createTempFile would make it owner-only,
        // and the mode survives the move), removed again if anything fails.
        Path tmp = dir.resolve("catalog.json.tmp");
        try {
            Files.createDirectories(dir);
            try (var out = Files.newOutputStream(tmp)) {
                json.writeValue(out, catalog);
            }
            Files.move(tmp, dir.resolve("catalog.json"), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException | RuntimeException e) {
            try {
                Files.deleteIfExists(tmp);
            } catch (IOException ignored) {
                // The original error matters more.
            }
            throw e instanceof IOException io ? new UncheckedIOException("Could not write catalog.json", io) : (RuntimeException) e;
        }
        long issues = catalog.repos().stream().mapToLong(r -> r.issues().size()).sum();
        log.info("Exported {} repos and {} open issues to {}", catalog.repos().size(), issues, dir.resolve("catalog.json"));
        log.info("Exported {} public profiles", writeProfiles());
    }

    /** Writes every public profile into a fresh folder, then swaps it in for the old one. */
    private int writeProfiles() {
        Path target = dir.resolve("profiles");
        Path fresh = dir.resolve("profiles.tmp");
        try {
            deleteTree(fresh);
            Files.createDirectories(fresh);
            int written = 0;
            for (Profile p : profiles.publicProfiles()) {
                if (!LOGIN.matcher(p.login()).matches()) {
                    continue;
                }
                try (var out = Files.newOutputStream(fresh.resolve(p.login().toLowerCase(Locale.ROOT) + ".json"))) {
                    json.writeValue(out, p);
                }
                written++;
            }
            deleteTree(target);
            Files.move(fresh, target, StandardCopyOption.ATOMIC_MOVE);
            return written;
        } catch (IOException e) {
            throw new UncheckedIOException("Could not write profiles", e);
        }
    }

    private static void deleteTree(Path root) throws IOException {
        if (!Files.exists(root)) {
            return;
        }
        try (Stream<Path> paths = Files.walk(root)) {
            for (Path p : paths.sorted(Comparator.reverseOrder()).toList()) {
                Files.delete(p);
            }
        }
    }
}
