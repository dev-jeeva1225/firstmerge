package dev.firstmerge.api.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestIdFilterTest {

    private final RequestIdFilter filter = new RequestIdFilter();

    private String run(String incoming, AtomicReference<String> seenInMdc) throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/repos");
        if (incoming != null) {
            request.addHeader(RequestIdFilter.HEADER, incoming);
        }
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, new MockFilterChain() {
            @Override
            public void doFilter(jakarta.servlet.ServletRequest req, jakarta.servlet.ServletResponse res) {
                seenInMdc.set(MDC.get(RequestIdFilter.MDC_KEY));
            }
        });
        return response.getHeader(RequestIdFilter.HEADER);
    }

    @Test
    void givesEachRequestAnIdInTheLogsAndTheResponse() throws Exception {
        var seen = new AtomicReference<String>();
        String id = run(null, seen);
        assertThat(id).matches("[0-9a-f]{12}");
        assertThat(seen.get()).isEqualTo(id);
        assertThat(MDC.get(RequestIdFilter.MDC_KEY)).isNull(); // cleared after the request
    }

    @Test
    void neverTakesTheIdFromTheClient() throws Exception {
        var seen = new AtomicReference<String>();
        String id = run("chosen-by-the-client", seen);
        assertThat(id).matches("[0-9a-f]{12}");
        assertThat(run("abc\n{\"level\":\"FATAL\"}", seen)).matches("[0-9a-f]{12}");
        assertThat(run(null, seen)).isNotEqualTo(id);
    }

    @Test
    void theErrorDispatchKeepsTheSameId() throws Exception {
        assertThat(filter.shouldNotFilterErrorDispatch()).isFalse();
    }

    @Test
    void anUnexpectedErrorNamesTheRequestIdSoAReportCanBeMatched() {
        MDC.put(RequestIdFilter.MDC_KEY, "aaaabbbbcccc");
        try {
            ProblemDetail problem = new ApiExceptionHandler().unexpected(new IllegalStateException("boom"));
            assertThat(problem.getStatus()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR.value());
            assertThat(problem.getDetail()).isEqualTo("Something went wrong. Try again later. Reference: aaaabbbbcccc.");
            assertThat(problem.getDetail()).doesNotContain("boom");
            assertThat(problem.getProperties()).containsEntry("requestId", "aaaabbbbcccc");
        } finally {
            MDC.clear();
        }
    }
}
