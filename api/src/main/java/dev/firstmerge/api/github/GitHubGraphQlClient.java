package dev.firstmerge.api.github;

import dev.firstmerge.api.config.FirstMergeProperties;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.databind.JsonNode;

/**
 * The only way the API talks to GitHub's GraphQL endpoint.
 *
 * <p>Every query must select {@code rateLimit { remaining resetAt }}: the client records it and
 * throws {@link RateLimitLowException} when the budget falls below the floor, so a sync stops
 * cleanly instead of failing half way. Server errors and secondary rate limits are retried with
 * backoff. The token is sent only in the Authorization header and is never logged.
 */
@Component
public class GitHubGraphQlClient {

    private static final Logger log = LoggerFactory.getLogger(GitHubGraphQlClient.class);

    private final RestClient http;
    private final FirstMergeProperties.GitHub props;
    private final Sleeper sleeper;
    private static final Duration SECONDARY_LIMIT_WAIT = Duration.ofSeconds(60);

    private final AtomicInteger lastRemaining = new AtomicInteger(-1);

    public GitHubGraphQlClient(RestClient.Builder builder, FirstMergeProperties properties, Sleeper sleeper) {
        this.props = properties.github();
        this.sleeper = sleeper;
        // HTTPS negotiates HTTP/2 through ALPN. Plain HTTP (local mocks) stays on HTTP/1.1, since
        // an h2c upgrade attempt is rejected by many test servers.
        var version = props.baseUrl().startsWith("https://") ? HttpClient.Version.HTTP_2 : HttpClient.Version.HTTP_1_1;
        var jdk = HttpClient.newBuilder().version(version).connectTimeout(props.connectTimeout()).build();
        var factory = new JdkClientHttpRequestFactory(jdk);
        factory.setReadTimeout(props.readTimeout());
        this.http = builder.baseUrl(props.baseUrl())
                .requestFactory(factory)
                .defaultHeader("Accept", "application/vnd.github+json")
                .defaultHeader("User-Agent", "firstmerge-sync")
                .build();
    }

    public boolean hasToken() {
        return !props.token().isBlank();
    }

    /** Remaining GraphQL points after the last call, or -1 before the first call. */
    public int lastRemaining() {
        return lastRemaining.get();
    }

    /** Runs a query and returns its {@code data} node. */
    public JsonNode query(String query, Map<String, Object> variables) {
        if (!hasToken()) {
            throw new GitHubException("GITHUB_TOKEN is not set");
        }
        var body = Map.of("query", query, "variables", variables);
        GitHubException last = null;
        for (int attempt = 1; attempt <= props.maxAttempts(); attempt++) {
            Duration wait;
            try {
                JsonNode response = http.post()
                        .uri("/graphql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Authorization", "Bearer " + props.token())
                        .body(body)
                        .retrieve()
                        .body(JsonNode.class);
                return handle(response);
            } catch (RestClientResponseException e) {
                int code = e.getStatusCode().value();
                var headers = e.getResponseHeaders();
                if ((code == 403 || code == 429) && headers != null
                        && "0".equals(headers.getFirst("x-ratelimit-remaining"))) {
                    throw new RateLimitLowException(0); // primary limit used up: stop the run
                }
                if (!retryable(e.getStatusCode())) {
                    throw new GitHubException("GitHub GraphQL returned HTTP " + code);
                }
                last = new GitHubException("GitHub GraphQL returned HTTP " + code);
                // Secondary rate limits: GitHub asks for Retry-After, else at least a minute.
                wait = code == 403 || code == 429
                        ? retryAfter(e).orElse(SECONDARY_LIMIT_WAIT)
                        : props.retryBackoff().multipliedBy(attempt);
            } catch (RestClientException e) {
                last = new GitHubException("GitHub GraphQL request failed: " + e.getClass().getSimpleName(), e);
                wait = props.retryBackoff().multipliedBy(attempt);
            }
            if (attempt < props.maxAttempts()) {
                pause(wait);
            }
        }
        throw last;
    }

    private JsonNode handle(JsonNode response) {
        if (response == null) {
            throw new GitHubException("GitHub GraphQL returned an empty body");
        }
        JsonNode errors = response.path("errors");
        JsonNode data = response.path("data");
        if (errors.isArray() && !errors.isEmpty()) {
            for (JsonNode error : errors) {
                if ("RATE_LIMITED".equals(error.path("type").asString())) {
                    throw new RateLimitLowException(0);
                }
            }
            if (data.isMissingNode() || data.isNull()) {
                throw new GitHubException("GitHub GraphQL error: " + errors.get(0).path("type").asString("UNKNOWN"));
            }
            // Partial result: fields that failed are null in data; callers must check them.
            log.warn("GitHub GraphQL returned {} partial error(s), first type {}", errors.size(),
                    errors.get(0).path("type").asString("UNKNOWN"));
        }
        JsonNode rate = data.path("rateLimit");
        if (rate.has("remaining")) {
            int remaining = rate.get("remaining").asInt();
            lastRemaining.set(remaining);
            if (remaining < props.minRateLimitRemaining()) {
                throw new RateLimitLowException(remaining);
            }
        }
        return data;
    }

    private static boolean retryable(HttpStatusCode status) {
        int code = status.value();
        return code == 403 || code == 429 || code == 502 || code == 503 || code == 504;
    }

    private static java.util.Optional<Duration> retryAfter(RestClientResponseException e) {
        var headers = e.getResponseHeaders();
        String value = headers == null ? null : headers.getFirst("Retry-After");
        if (value == null) {
            return java.util.Optional.empty();
        }
        try {
            long seconds = Math.max(1, Math.min(Long.parseLong(value.trim()), 300));
            return java.util.Optional.of(Duration.ofSeconds(seconds));
        } catch (NumberFormatException ignored) {
            return java.util.Optional.empty();
        }
    }

    private void pause(Duration duration) {
        log.warn("GitHub call failed, retrying in {} ms", duration.toMillis());
        try {
            sleeper.sleep(duration);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new GitHubException("Interrupted while waiting to retry", e);
        }
    }
}
