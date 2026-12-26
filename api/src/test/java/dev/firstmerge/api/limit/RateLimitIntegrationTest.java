package dev.firstmerge.api.limit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.firstmerge.api.TestcontainersConfig;
import dev.firstmerge.api.auth.SessionUser;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** The rate limits, CORS and security headers as a client sees them (Phase 5a, D27). */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
class RateLimitIntegrationTest {

    static final SessionUser DEV = new SessionUser(4242, "new-dev", null, null);
    static final SessionUser OTHER = new SessionUser(7, "someone-else", null, null);

    @Autowired
    MockMvc mvc;

    @Autowired
    RateLimiter limiter;

    @BeforeEach
    void reset() {
        limiter.clear();
    }

    static RequestPostProcessor as(SessionUser user) {
        return authentication(UsernamePasswordAuthenticationToken.authenticated(
                user, null, AuthorityUtils.createAuthorityList("ROLE_USER")));
    }

    static RequestPostProcessor from(String ip) {
        return request -> {
            request.setRemoteAddr(ip);
            return request;
        };
    }

    int addPr(SessionUser user) throws Exception {
        return mvc.perform(post("/api/me/prs").with(as(user)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\": \"not a pull request link\"}"))
                .andReturn().getResponse().getStatus();
    }

    @Test
    void theEleventhPrInAnHourIsRefusedForThatUserOnly() throws Exception {
        for (int i = 0; i < 10; i++) {
            assertThat(addPr(DEV)).isNotEqualTo(429);
        }
        mvc.perform(post("/api/me/prs").with(as(DEV)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"url\": \"x\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("Content-Type", MediaType.APPLICATION_PROBLEM_JSON_VALUE))
                .andExpect(header().exists("Retry-After"))
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.startsWith("Too many requests. Try again in")));
        assertThat(addPr(OTHER)).isNotEqualTo(429);
    }

    @Test
    void theCatalogueApiCountsPerClientIp() throws Exception {
        for (int i = 0; i < 60; i++) {
            mvc.perform(get("/api/v1/repos").with(from("203.0.113.5"))).andExpect(status().isOk());
        }
        mvc.perform(get("/api/v1/repos").with(from("203.0.113.5"))).andExpect(status().isTooManyRequests());
        mvc.perform(get("/api/v1/repos").with(from("203.0.113.6"))).andExpect(status().isOk());
    }

    @Test
    void headRequestsCountAgainstTheSameLimitAsGet() throws Exception {
        for (int i = 0; i < 60; i++) {
            mvc.perform(head("/api/v1/repos").with(from("203.0.113.7"))).andExpect(status().isOk());
        }
        mvc.perform(get("/api/v1/repos").with(from("203.0.113.7"))).andExpect(status().isTooManyRequests());
    }

    @Test
    void theLoginStartIsLimitedBeforeSpringSecurityAnswersIt() throws Exception {
        for (int i = 0; i < 20; i++) {
            mvc.perform(get("/oauth2/authorization/github").with(from("203.0.113.9")))
                    .andExpect(status().is3xxRedirection());
        }
        mvc.perform(get("/oauth2/authorization/github").with(from("203.0.113.9")))
                .andExpect(status().isTooManyRequests());
    }

    @Test
    void healthChecksAreNeverLimited() throws Exception {
        for (int i = 0; i < 150; i++) {
            mvc.perform(get("/livez")).andExpect(status().isOk());
        }
    }

    @Test
    void noOriginIsGrantedCrossOriginAccess() throws Exception {
        // Same origin through the Vercel rewrite: the browser needs no CORS, so none is granted.
        mvc.perform(options("/api/me/prs")
                        .header("Origin", "https://evil.example")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
        mvc.perform(get("/api/v1/repos").header("Origin", "https://evil.example"))
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }

    @Test
    void signedInResponsesCarryTheSecurityHeaders() throws Exception {
        mvc.perform(get("/api/me").with(as(DEV)))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"))
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")));
    }
}
