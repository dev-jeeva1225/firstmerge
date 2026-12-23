package dev.firstmerge.api.sync;

import dev.firstmerge.api.catalog.Records.SeedRepo;
import dev.firstmerge.api.config.FirstMergeProperties;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Reads the curated list written by the curation tool ({@code data/repos.json}). */
@Component
public class SeedRepos {

    /** GitHub owner/name rules; anything else is rejected before it reaches a query. */
    private static final Pattern FULL_NAME = Pattern.compile("[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}");

    private final JsonMapper json;
    private final Path file;

    public SeedRepos(JsonMapper json, FirstMergeProperties properties) {
        this.json = json;
        this.file = Path.of(properties.sync().reposFile());
    }

    public List<SeedRepo> load() {
        if (!Files.isReadable(file)) {
            throw new IllegalStateException("Repo list not found: " + file.toAbsolutePath());
        }
        JsonNode root = json.readTree(file.toFile());
        List<SeedRepo> repos = new ArrayList<>();
        for (JsonNode n : root) {
            String name = n.path("full_name").asString("");
            if (!FULL_NAME.matcher(name).matches()) {
                throw new IllegalStateException("Invalid repo name in " + file + ": " + name);
            }
            List<String> stack = new ArrayList<>();
            n.path("stack").forEach(s -> stack.add(s.asString()));
            repos.add(new SeedRepo(name, List.copyOf(stack)));
        }
        return repos;
    }
}
