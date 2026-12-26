package dev.firstmerge.api.limit;

import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.server.PathContainer;
import org.springframework.web.util.pattern.PathPattern;
import org.springframework.web.util.pattern.PathPatternParser;

/**
 * Token buckets in memory (D27). The API runs as one instance, so nothing needs to be shared,
 * and a restart that forgets the counts is harmless. The number of buckets is capped, so a flood
 * of new keys (spoofed IPs) cannot grow memory: the least recently used bucket is dropped.
 */
public class RateLimiter {

    /** Who a limit counts: a signed-in GitHub user, or a client IP. */
    public enum Scope {
        USER,
        IP
    }

    /**
     * One limit. {@code method} null matches any method. {@code globalCapacity} 0 means no global
     * ceiling; otherwise all keys together share that many requests per {@code period}, the backstop
     * when the key itself can be faked.
     */
    public record Rule(
            String name, Scope scope, String method, PathPattern path, int capacity, Duration period, int globalCapacity) {

        public static Rule of(String name, Scope scope, String method, String path, int capacity, Duration period,
                int globalCapacity) {
            return new Rule(name, scope, method, PathPatternParser.defaultInstance.parse(path), capacity, period,
                    globalCapacity);
        }

        boolean matches(String requestMethod, PathContainer requestPath) {
            // Spring MVC answers HEAD with the GET handler, so HEAD must count as GET.
            String effective = "HEAD".equals(requestMethod) ? "GET" : requestMethod;
            return (method == null || method.equals(effective)) && path.matches(requestPath);
        }
    }

    /** A refusal: which rule, and how long until a request would pass. */
    public record Refusal(String rule, Duration retryAfter) {}

    static final int MAX_BUCKETS = 20_000;

    private final List<Rule> rules;

    private final Map<String, Bucket> buckets = new LinkedHashMap<>(256, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Bucket> eldest) {
            return size() > MAX_BUCKETS;
        }
    };

    public RateLimiter(List<Rule> rules) {
        this.rules = List.copyOf(rules);
    }

    /** The first rule of this scope that matches the request, if any. */
    public Optional<Rule> ruleFor(Scope scope, String method, String path) {
        PathContainer container = PathContainer.parsePath(path);
        return rules.stream().filter(r -> r.scope() == scope && r.matches(method, container)).findFirst();
    }

    /** Takes one token for {@code key} under {@code rule}; empty when the request may pass. */
    public Optional<Refusal> take(Rule rule, String key) {
        ConsumptionProbe own = bucket(rule.name() + "|" + key, rule.capacity(), rule.period()).tryConsumeAndReturnRemaining(1);
        if (!own.isConsumed()) {
            return Optional.of(refusal(rule, own));
        }
        if (rule.globalCapacity() > 0) {
            ConsumptionProbe all = bucket(rule.name() + "|*", rule.globalCapacity(), rule.period()).tryConsumeAndReturnRemaining(1);
            if (!all.isConsumed()) {
                return Optional.of(refusal(rule, all));
            }
        }
        return Optional.empty();
    }

    /** Forgets every count. For tests. */
    public void clear() {
        synchronized (buckets) {
            buckets.clear();
        }
    }

    int size() {
        synchronized (buckets) {
            return buckets.size();
        }
    }

    private Bucket bucket(String key, int capacity, Duration period) {
        synchronized (buckets) {
            return buckets.computeIfAbsent(key, k -> Bucket.builder()
                    .addLimit(limit -> limit.capacity(capacity).refillGreedy(capacity, period))
                    .build());
        }
    }

    private static Refusal refusal(Rule rule, ConsumptionProbe probe) {
        return new Refusal(rule.name(), Duration.ofNanos(probe.getNanosToWaitForRefill()));
    }
}
