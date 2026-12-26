package dev.firstmerge.api.limit;

import static dev.firstmerge.api.limit.RateLimiter.Scope.IP;
import static dev.firstmerge.api.limit.RateLimiter.Scope.USER;

import dev.firstmerge.api.limit.RateLimiter.Rule;
import java.time.Duration;
import java.util.List;
import tools.jackson.databind.json.JsonMapper;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.core.env.Environment;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;

/**
 * The limits (D27). Signed-in calls count per GitHub user: an IP can be faked by calling Render
 * directly, a session cannot. Anonymous calls count per IP, with a global ceiling per group as the
 * backstop. The numbers are generous for a person and small for a script.
 */
@Configuration(proxyBeanMethods = false)
class RateLimits {

    private static final Duration MINUTE = Duration.ofMinutes(1);
    private static final Duration HOUR = Duration.ofHours(1);

    static final List<Rule> RULES = List.of(
            // Login start and callback. Each start writes a session row (the OAuth state) to Neon.
            // The global ceiling is high on purpose: an IP can be faked, and a low shared ceiling
            // would let one script lock everyone out of sign-in. It only bounds the rows.
            Rule.of("login", IP, null, "/oauth2/authorization/**", 20, Duration.ofMinutes(10), 5_000),
            Rule.of("login", IP, null, "/login/oauth2/**", 20, Duration.ofMinutes(10), 5_000),
            // The public catalogue API. The web app never calls it (D11); it exists for scripts.
            Rule.of("catalog", IP, "GET", "/api/v1/**", 60, MINUTE, 600),
            // Adding or refreshing a PR spends the app's GitHub token, shared by every user.
            Rule.of("track-add", USER, "POST", "/api/me/prs", 10, HOUR, 200),
            Rule.of("track-refresh", USER, "POST", "/api/me/prs/{id}/refresh", 30, HOUR, 300),
            Rule.of("me-write", USER, "POST", "/api/me/**", 60, HOUR, 0),
            Rule.of("me-write", USER, "PUT", "/api/me/**", 60, HOUR, 0),
            Rule.of("me-write", USER, "DELETE", "/api/me/**", 60, HOUR, 0),
            Rule.of("me-read", USER, "GET", "/api/me/**", 120, MINUTE, 0));

    @Bean
    RateLimiter rateLimiter(@Value("${firstmerge.rate-limits.enabled:true}") boolean enabled, Environment env) {
        return limiter(enabled, env.matchesProfiles("loadtest"));
    }

    /**
     * Off only for the load test's capacity run (loadtest/run.sh), which measures what the app
     * itself can serve; the flood run keeps the limits on. The switch is refused unless the
     * {@code loadtest} profile is active, so a stray setting can never start production unprotected.
     */
    static RateLimiter limiter(boolean enabled, boolean loadtestProfile) {
        if (!enabled) {
            if (!loadtestProfile) {
                throw new IllegalStateException(
                        "firstmerge.rate-limits.enabled=false is allowed only with the loadtest profile");
            }
            LoggerFactory.getLogger(RateLimits.class).warn("Rate limits are OFF (firstmerge.rate-limits.enabled=false)");
            return new RateLimiter(List.of());
        }
        return new RateLimiter(RULES);
    }

    /**
     * Before Spring Security (order -100): the login endpoints are answered inside its chain, so a
     * filter after it would never see them. Runs after the forwarded-header filter, so the client IP
     * is the one Vercel reports.
     */
    @Bean
    FilterRegistrationBean<RateLimitFilter> ipRateLimit(RateLimiter limiter, JsonMapper json) {
        var registration = new FilterRegistrationBean<>(new RateLimitFilter(limiter, RateLimiter.Scope.IP, json));
        registration.setOrder(-110);
        registration.setName("ipRateLimit");
        return registration;
    }

    /** After Spring Security, so the signed-in user is known. */
    @Bean
    FilterRegistrationBean<RateLimitFilter> userRateLimit(RateLimiter limiter, JsonMapper json) {
        var registration = new FilterRegistrationBean<>(new RateLimitFilter(limiter, RateLimiter.Scope.USER, json));
        registration.setOrder(Ordered.LOWEST_PRECEDENCE - 100);
        registration.setName("userRateLimit");
        return registration;
    }
}
