package dev.firstmerge.api.github;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.github.tomakehurst.wiremock.junit5.WireMockExtension;
import com.github.tomakehurst.wiremock.stubbing.Scenario;
import dev.firstmerge.api.config.FirstMergeProperties;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.web.client.RestClient;

class GitHubGraphQlClientTest {

    @RegisterExtension
    static WireMockExtension gh = WireMockExtension.newInstance().options(wireMockConfig().dynamicPort()).build();

    static final String OK = """
            {"data": {"rateLimit": {"remaining": 4900, "resetAt": "2026-12-23T01:00:00Z"}, "viewer": {"login": "x"}}}
            """;

    GitHubGraphQlClient client(String token, int minRemaining) {
        var props = new FirstMergeProperties(
                new FirstMergeProperties.GitHub(gh.baseUrl(), token, Duration.ofSeconds(2), Duration.ofSeconds(2), 3,
                        Duration.ofMillis(1), minRemaining),
                new FirstMergeProperties.Sync("x", List.of("good first issue"), Duration.ofDays(365), 10, 4,
                        Duration.ofDays(21)),
                new FirstMergeProperties.Health(Duration.ofDays(90), 3, 5),
                new FirstMergeProperties.Auth("http://localhost", "", "", "https://github.com", false));
        return new GitHubGraphQlClient(RestClient.builder(), props, d -> {});
    }

    @Test
    void sendsBearerTokenAndRecordsRateLimit() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(OK)));
        var c = client("secret-token", 100);
        var data = c.query("query { viewer { login } }", Map.of());
        assertThat(data.path("viewer").path("login").asString()).isEqualTo("x");
        assertThat(c.lastRemaining()).isEqualTo(4900);
        gh.verify(postRequestedFor(urlEqualTo("/graphql")).withHeader("Authorization", equalTo("Bearer secret-token")));
    }

    @Test
    void retriesServerErrorsThenSucceeds() {
        gh.stubFor(post(urlEqualTo("/graphql")).inScenario("flaky").whenScenarioStateIs(Scenario.STARTED)
                .willReturn(aResponse().withStatus(502)).willSetStateTo("ok"));
        gh.stubFor(post(urlEqualTo("/graphql")).inScenario("flaky").whenScenarioStateIs("ok")
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(OK)));
        assertThat(client("t", 100).query("q", Map.of()).has("viewer")).isTrue();
        gh.verify(2, postRequestedFor(urlEqualTo("/graphql")));
    }

    @Test
    void doesNotRetryUnauthorizedAndNeverLeaksTheToken() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withStatus(401).withBody("Bad credentials")));
        assertThatThrownBy(() -> client("secret-token", 100).query("q", Map.of()))
                .isInstanceOf(GitHubException.class)
                .hasMessageContaining("401")
                .hasMessageNotContaining("secret-token")
                .hasMessageNotContaining("Bad credentials");
        gh.verify(1, postRequestedFor(urlEqualTo("/graphql")));
    }

    @Test
    void stopsWhenBudgetIsLow() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withHeader("Content-Type", "application/json")
                .withBody("{\"data\": {\"rateLimit\": {\"remaining\": 50}}}")));
        assertThatThrownBy(() -> client("t", 200).query("q", Map.of())).isInstanceOf(RateLimitLowException.class);
    }

    @Test
    void graphQlErrorsWithoutDataFail() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withHeader("Content-Type", "application/json")
                .withBody("{\"errors\": [{\"type\": \"NOT_FOUND\", \"message\": \"x\"}]}")));
        assertThatThrownBy(() -> client("t", 100).query("q", Map.of())).hasMessageContaining("NOT_FOUND");
    }

    @Test
    void primaryRateLimitStopsTheRunWithoutRetrying() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withStatus(403)
                .withHeader("x-ratelimit-remaining", "0")));
        assertThatThrownBy(() -> client("t", 100).query("q", Map.of())).isInstanceOf(RateLimitLowException.class);
        gh.verify(1, postRequestedFor(urlEqualTo("/graphql")));
    }

    @Test
    void rateLimitedGraphQlErrorStopsTheRun() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withHeader("Content-Type", "application/json")
                .withBody("{\"errors\": [{\"type\": \"RATE_LIMITED\", \"message\": \"x\"}]}")));
        assertThatThrownBy(() -> client("t", 100).query("q", Map.of())).isInstanceOf(RateLimitLowException.class);
    }

    @Test
    void doesNotSleepAfterTheLastAttempt() {
        gh.stubFor(post(urlEqualTo("/graphql")).willReturn(aResponse().withStatus(502)));
        var sleeps = new java.util.concurrent.atomic.AtomicInteger();
        var props = new FirstMergeProperties(
                new FirstMergeProperties.GitHub(gh.baseUrl(), "t", Duration.ofSeconds(2), Duration.ofSeconds(2), 3,
                        Duration.ofMillis(1), 100),
                new FirstMergeProperties.Sync("x", List.of("good first issue"), Duration.ofDays(365), 10, 4,
                        Duration.ofDays(21)),
                new FirstMergeProperties.Health(Duration.ofDays(90), 3, 5),
                new FirstMergeProperties.Auth("http://localhost", "", "", "https://github.com", false));
        var c = new GitHubGraphQlClient(RestClient.builder(), props, d -> sleeps.incrementAndGet());
        assertThatThrownBy(() -> c.query("q", Map.of())).isInstanceOf(GitHubException.class);
        gh.verify(3, postRequestedFor(urlEqualTo("/graphql")));
        assertThat(sleeps.get()).isEqualTo(2);
    }

    @Test
    void refusesToRunWithoutToken() {
        assertThatThrownBy(() -> client("", 100).query("q", Map.of())).hasMessageContaining("GITHUB_TOKEN");
    }
}
