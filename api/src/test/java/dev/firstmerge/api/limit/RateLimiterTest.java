package dev.firstmerge.api.limit;

import static dev.firstmerge.api.limit.RateLimiter.Scope.IP;
import static dev.firstmerge.api.limit.RateLimiter.Scope.USER;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.firstmerge.api.limit.RateLimiter.Rule;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

class RateLimiterTest {

    private static final Duration HOUR = Duration.ofHours(1);

    @Test
    void eachKeyHasItsOwnBucket() {
        var limiter = new RateLimiter(List.of(Rule.of("r", USER, "POST", "/a", 2, HOUR, 0)));
        Rule rule = limiter.ruleFor(USER, "POST", "/a").orElseThrow();
        assertThat(limiter.take(rule, "u1")).isEmpty();
        assertThat(limiter.take(rule, "u1")).isEmpty();
        var refusal = limiter.take(rule, "u1");
        assertThat(refusal).isPresent();
        assertThat(refusal.get().rule()).isEqualTo("r");
        assertThat(refusal.get().retryAfter()).isPositive().isLessThanOrEqualTo(HOUR);
        assertThat(limiter.take(rule, "u2")).isEmpty();
    }

    @Test
    void theGlobalCeilingHoldsWhenEveryRequestClaimsANewIp() {
        var limiter = new RateLimiter(List.of(Rule.of("r", IP, null, "/login/**", 5, HOUR, 3)));
        Rule rule = limiter.ruleFor(IP, "GET", "/login/x").orElseThrow();
        assertThat(limiter.take(rule, "10.0.0.1")).isEmpty();
        assertThat(limiter.take(rule, "10.0.0.2")).isEmpty();
        assertThat(limiter.take(rule, "10.0.0.3")).isEmpty();
        assertThat(limiter.take(rule, "10.0.0.4")).isPresent();
    }

    @Test
    void picksTheFirstMatchingRuleOfTheScope() {
        var limiter = new RateLimiter(List.of(
                Rule.of("add", USER, "POST", "/api/me/prs", 1, HOUR, 0),
                Rule.of("write", USER, "POST", "/api/me/**", 1, HOUR, 0),
                Rule.of("ip", IP, null, "/api/v1/**", 1, HOUR, 0)));
        assertThat(limiter.ruleFor(USER, "POST", "/api/me/prs")).get().extracting(Rule::name).isEqualTo("add");
        assertThat(limiter.ruleFor(USER, "POST", "/api/me/prs/3/refresh")).get().extracting(Rule::name).isEqualTo("write");
        assertThat(limiter.ruleFor(USER, "GET", "/api/me/prs")).isEmpty();
        assertThat(limiter.ruleFor(USER, "GET", "/api/v1/repos")).isEmpty();
        assertThat(limiter.ruleFor(IP, "GET", "/api/v1/repos")).get().extracting(Rule::name).isEqualTo("ip");
    }

    @Test
    void theNumberOfBucketsIsCapped() {
        var limiter = new RateLimiter(List.of(Rule.of("r", IP, null, "/x", 1, HOUR, 0)));
        Rule rule = limiter.ruleFor(IP, "GET", "/x").orElseThrow();
        for (int i = 0; i < RateLimiter.MAX_BUCKETS + 50; i++) {
            limiter.take(rule, "ip" + i);
        }
        assertThat(limiter.size()).isEqualTo(RateLimiter.MAX_BUCKETS);
    }

    @Test
    void theSwitchIsOnByDefaultAndOffOnlyUnderTheLoadtestProfile() {
        assertThat(RateLimits.limiter(true, false).ruleFor(USER, "POST", "/api/me/prs")).isPresent();
        assertThat(RateLimits.limiter(false, true).ruleFor(USER, "POST", "/api/me/prs")).isEmpty();
        assertThat(RateLimits.limiter(false, true).ruleFor(IP, "GET", "/api/v1/repos")).isEmpty();
        assertThatThrownBy(() -> RateLimits.limiter(false, false))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("loadtest profile");
    }

    @Test
    void theProductionRulesSendAddingAPrToItsOwnLimit() {
        var limiter = new RateLimiter(RateLimits.RULES);
        assertThat(limiter.ruleFor(USER, "POST", "/api/me/prs")).get().extracting(Rule::name).isEqualTo("track-add");
        assertThat(limiter.ruleFor(USER, "POST", "/api/me/prs/9/refresh")).get().extracting(Rule::name)
                .isEqualTo("track-refresh");
        assertThat(limiter.ruleFor(USER, "DELETE", "/api/me/prs/9")).get().extracting(Rule::name).isEqualTo("me-write");
        assertThat(limiter.ruleFor(IP, "GET", "/oauth2/authorization/github")).get().extracting(Rule::name)
                .isEqualTo("login");
        assertThat(limiter.ruleFor(IP, "HEAD", "/api/v1/issues")).get().extracting(Rule::name).isEqualTo("catalog");
        assertThat(limiter.ruleFor(USER, "HEAD", "/api/me/prs")).get().extracting(Rule::name).isEqualTo("me-read");
        assertThat(limiter.ruleFor(IP, "GET", "/livez")).isEmpty();
        assertThat(limiter.ruleFor(IP, "GET", "/actuator/health/readiness")).isEmpty();
    }
}
