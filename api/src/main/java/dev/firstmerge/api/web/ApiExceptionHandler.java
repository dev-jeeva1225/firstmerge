package dev.firstmerge.api.web;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * Every /api error is RFC 9457 ProblemDetail. Framework errors (bad parameter types, unknown
 * routes) use Spring's handling; anything unexpected becomes a 500 with a fixed message, so no
 * stack trace or internal detail ever reaches a client.
 */
@RestControllerAdvice
class ApiExceptionHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler(CatalogController.BadRequest.class)
    ProblemDetail badRequest(CatalogController.BadRequest e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
    }

    @ExceptionHandler(Exception.class)
    ProblemDetail unexpected(Exception e) {
        log.error("Unhandled API error", e);
        // The request id lets a user's report be matched to this log line (D29).
        String id = MDC.get(RequestIdFilter.MDC_KEY);
        String detail = "Something went wrong. Try again later." + (id == null ? "" : " Reference: " + id + ".");
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.INTERNAL_SERVER_ERROR, detail);
        if (id != null) {
            problem.setProperty("requestId", id);
        }
        return problem;
    }
}
