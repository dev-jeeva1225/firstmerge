package dev.firstmerge.api.track;

import org.springframework.http.HttpStatus;

/** A refusal with a fixed, safe message for the user (shown as RFC 9457 ProblemDetail). */
public class TrackException extends RuntimeException {

    private final HttpStatus status;

    TrackException(HttpStatus status, String message) {
        super(message);
        this.status = status;
    }

    public HttpStatus status() {
        return status;
    }
}
