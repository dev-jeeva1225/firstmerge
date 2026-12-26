package dev.firstmerge.api.config;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties("firstmerge")
public record FirstMergeProperties(
        @DefaultValue GitHub github, @DefaultValue Sync sync, @DefaultValue Health health, @DefaultValue Auth auth) {

    /**
     * GitHub login (D22). {@code webUrl} is github.com (the authorize and token pages); the
     * user's profile comes from {@code github.baseUrl}. Both are overridable for tests.
     */
    public record Auth(
            @DefaultValue("http://localhost:5173") String publicUrl,
            @DefaultValue("") String clientId,
            @DefaultValue("") String clientSecret,
            @DefaultValue("https://github.com") String webUrl) {

        public boolean configured() {
            return !clientId.isBlank() && !clientSecret.isBlank();
        }
    }

    public record GitHub(
            @DefaultValue("https://api.github.com") String baseUrl,
            @DefaultValue("") String token,
            @DefaultValue("10s") Duration connectTimeout,
            @DefaultValue("30s") Duration readTimeout,
            @DefaultValue("3") int maxAttempts,
            @DefaultValue("2s") Duration retryBackoff,
            @DefaultValue("200") int minRateLimitRemaining) {}

    public record Sync(
            @DefaultValue("../data/repos.json") String reposFile,
            @DefaultValue({"good first issue", "help wanted", "beginner", "easy", "first-timers-only"})
                    List<String> beginnerLabels,
            @DefaultValue("365d") Duration prBackfill,
            @DefaultValue("10") int maxPrPages,
            @DefaultValue("4") int maxIssuePages,
            @DefaultValue("21d") Duration claimTtl,
            // Repos whose maintainers asked not to be listed (D28). A missing file means none.
            @DefaultValue("../data/opt-out.txt") String optOutFile) {}

    public record Health(
            @DefaultValue("90d") Duration window,
            @DefaultValue("3") int minNewcomerPrs,
            @DefaultValue("5") int closedToOutsidersMinDecided) {}
}
