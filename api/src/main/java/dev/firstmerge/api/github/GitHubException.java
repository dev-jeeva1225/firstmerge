package dev.firstmerge.api.github;

/** A GitHub call failed after retries. Messages never contain tokens or response bodies. */
public class GitHubException extends RuntimeException {

    public GitHubException(String message) {
        super(message);
    }

    public GitHubException(String message, Throwable cause) {
        super(message, cause);
    }
}
