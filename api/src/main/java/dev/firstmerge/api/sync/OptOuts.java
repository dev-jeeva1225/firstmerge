package dev.firstmerge.api.sync;

import dev.firstmerge.api.catalog.Records.SeedRepo;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The maintainers' opt-out list, {@code data/opt-out.txt} (D28): one {@code owner/name} or
 * {@code owner/*} per line, {@code #} starts a comment, case does not matter. An opted-out repo is
 * never synced, exported or offered for tracking, even if the curated list still names it.
 */
public record OptOuts(Set<String> repos, Set<String> owners) {

    private static final Pattern REPO = Pattern.compile("[a-z0-9](?:[a-z0-9-]{0,38})/[a-z0-9._-]{1,100}");
    private static final Pattern OWNER = Pattern.compile("[a-z0-9](?:[a-z0-9-]{0,38})/\\*");

    public OptOuts {
        repos = Set.copyOf(repos);
        owners = Set.copyOf(owners);
    }

    public static OptOuts none() {
        return new OptOuts(Set.of(), Set.of());
    }

    /** A missing file is an empty list; a malformed line fails the job, like a bad repo name. */
    public static OptOuts load(Path file) {
        if (!Files.exists(file)) {
            return none();
        }
        try {
            return parse(Files.readAllLines(file));
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot read the opt-out list " + file, e);
        }
    }

    public static OptOuts parse(List<String> lines) {
        Set<String> repos = new HashSet<>();
        Set<String> owners = new HashSet<>();
        for (String raw : lines) {
            int hash = raw.indexOf('#');
            String line = (hash >= 0 ? raw.substring(0, hash) : raw).strip().toLowerCase(Locale.ROOT);
            if (line.isEmpty()) {
                continue;
            }
            if (OWNER.matcher(line).matches()) {
                owners.add(line.substring(0, line.length() - 2));
            } else if (REPO.matcher(line).matches()) {
                repos.add(line);
            } else {
                throw new IllegalStateException("Invalid line in the opt-out list: " + raw.strip());
            }
        }
        return new OptOuts(repos, owners);
    }

    public boolean covers(String fullName) {
        String name = fullName.toLowerCase(Locale.ROOT);
        int slash = name.indexOf('/');
        return repos.contains(name) || (slash > 0 && owners.contains(name.substring(0, slash)));
    }

    public List<SeedRepo> filter(List<SeedRepo> seeds) {
        return seeds.stream().filter(s -> !covers(s.fullName())).toList();
    }
}
