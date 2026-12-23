package dev.firstmerge.api.github;

/** The remaining GraphQL budget fell below the configured floor; the run should stop cleanly. */
public class RateLimitLowException extends GitHubException {

    private final int remaining;

    public RateLimitLowException(int remaining) {
        super("GitHub GraphQL budget low: " + remaining + " points left");
        this.remaining = remaining;
    }

    public int remaining() {
        return remaining;
    }
}
