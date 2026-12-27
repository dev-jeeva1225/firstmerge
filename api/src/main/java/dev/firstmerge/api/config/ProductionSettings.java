package dev.firstmerge.api.config;

import java.util.ArrayList;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * The server on Render refuses to start with a setting that would fall back to a local default
 * (D31): a localhost database, a localhost or plain-http public URL, or no GitHub login. A
 * missing secret is then a failed deploy with a clear message, not a server that runs wrong.
 * The load test runs the same image with the {@code loadtest} profile, which has no OAuth App,
 * so login is not required there.
 */
@Component
@Profile("prod")
public class ProductionSettings {

    public ProductionSettings(
            @Value("${spring.datasource.url:}") String databaseUrl,
            FirstMergeProperties properties,
            Environment env) {
        List<String> problems = problems(databaseUrl, properties.auth(), env.matchesProfiles("loadtest"));
        if (!problems.isEmpty()) {
            throw new IllegalStateException("Production settings are incomplete: " + String.join("; ", problems));
        }
    }

    static List<String> problems(String databaseUrl, FirstMergeProperties.Auth auth, boolean loadtest) {
        List<String> problems = new ArrayList<>();
        if (databaseUrl.isBlank() || isLocal(databaseUrl)) {
            problems.add("SPRING_DATASOURCE_URL must point at the production database");
        }
        if (loadtest) {
            return problems;
        }
        if (isLocal(auth.publicUrl()) || !auth.publicUrl().startsWith("https://")) {
            problems.add("FIRSTMERGE_PUBLIC_URL must be the site's https address");
        }
        if (!auth.configured()) {
            problems.add("GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are required");
        }
        return problems;
    }

    /** True when any host is local, or there is none (pgjdbc then means localhost). */
    static boolean isLocal(String url) {
        List<String> hosts = hostsOf(url);
        return hosts.isEmpty() || hosts.stream().anyMatch(ProductionSettings::isLocalHost);
    }

    private static boolean isLocalHost(String host) {
        return host.isEmpty()
                || host.equals("localhost")
                || host.startsWith("127.")
                || host.equals("0.0.0.0")
                || host.equals("::1")
                || host.equals("[::1]");
    }

    /** The hosts of a URL, including each host of a multi-host JDBC URL ({@code //a:1,b:2/db}). */
    private static List<String> hostsOf(String url) {
        String plain = url.startsWith("jdbc:") ? url.substring(5) : url;
        int start = plain.indexOf("//");
        if (start < 0) {
            return List.of();
        }
        String authority = plain.substring(start + 2).split("[/?#]", 2)[0];
        authority = authority.substring(authority.lastIndexOf('@') + 1);
        List<String> hosts = new ArrayList<>();
        for (String part : authority.split(",")) {
            String host = part.startsWith("[") ? part.substring(0, part.indexOf(']') + 1) : part.split(":", 2)[0];
            hosts.add(host.toLowerCase());
        }
        return hosts.stream().allMatch(String::isEmpty) ? List.of() : hosts;
    }
}
