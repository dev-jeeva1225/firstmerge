package dev.firstmerge.api.limit;

import dev.firstmerge.api.auth.SessionUser;
import dev.firstmerge.api.limit.RateLimiter.Refusal;
import dev.firstmerge.api.limit.RateLimiter.Rule;
import dev.firstmerge.api.limit.RateLimiter.Scope;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.json.JsonMapper;

/** Applies the rules of one scope and answers a refusal with a 429 ProblemDetail and Retry-After. */
class RateLimitFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(RateLimitFilter.class);

    private final RateLimiter limiter;
    private final Scope scope;
    private final JsonMapper json;

    RateLimitFilter(RateLimiter limiter, Scope scope, JsonMapper json) {
        this.limiter = limiter;
        this.scope = scope;
        this.json = json;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Optional<Rule> rule = limiter.ruleFor(scope, request.getMethod(), request.getRequestURI());
        String key = rule.isPresent() ? key(request) : null;
        if (key != null) {
            Optional<Refusal> refusal = limiter.take(rule.get(), key);
            if (refusal.isPresent()) {
                refuse(response, refusal.get());
                return;
            }
        }
        chain.doFilter(request, response);
    }

    /** Null when the request has no key in this scope (a USER rule without a signed-in user: Security refuses it). */
    private String key(HttpServletRequest request) {
        if (scope == Scope.IP) {
            return request.getRemoteAddr();
        }
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        return auth != null && auth.getPrincipal() instanceof SessionUser user ? "u" + user.githubId() : null;
    }

    private void refuse(HttpServletResponse response, Refusal refusal) throws IOException {
        // The rule name only: an IP or a user id would be personal data in the logs.
        log.info("Rate limit reached: {}", refusal.rule());
        long seconds = Math.max(1, (refusal.retryAfter().toMillis() + 999) / 1000);
        long minutes = (seconds + 59) / 60;
        response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
        response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(seconds));
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(response.getOutputStream(), ProblemDetail.forStatusAndDetail(HttpStatus.TOO_MANY_REQUESTS,
                "Too many requests. Try again in " + minutes + (minutes == 1 ? " minute." : " minutes.")));
    }
}
