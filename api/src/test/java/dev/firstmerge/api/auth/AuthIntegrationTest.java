package dev.firstmerge.api.auth;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.github.tomakehurst.wiremock.junit5.WireMockExtension;
import dev.firstmerge.api.TestcontainersConfig;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.web.util.UriComponentsBuilder;

/** The whole GitHub login, against a fake GitHub: redirect, callback, session, logout. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
class AuthIntegrationTest {

    static final String TOKEN = "gho_secret_token_that_must_not_be_stored";

    @RegisterExtension
    static WireMockExtension gh = WireMockExtension.newInstance().options(wireMockConfig().dynamicPort()).build();

    @DynamicPropertySource
    static void github(DynamicPropertyRegistry registry) {
        registry.add("firstmerge.github.base-url", gh::baseUrl);
        registry.add("firstmerge.auth.web-url", gh::baseUrl);
        registry.add("firstmerge.auth.client-id", () -> "test-client");
        registry.add("firstmerge.auth.client-secret", () -> "test-secret");
        registry.add("firstmerge.auth.public-url", () -> "http://app.test");
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    dev.firstmerge.api.limit.RateLimiter limiter;

    @BeforeEach
    void reset() {
        limiter.clear();
        jdbc.sql("TRUNCATE app_user, spring_session CASCADE").update();
        gh.stubFor(post(urlEqualTo("/login/oauth/access_token"))
                .willReturn(aResponse()
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"access_token\": \"" + TOKEN + "\", \"token_type\": \"bearer\", \"scope\": \"\"}")));
        gh.stubFor(get(urlPathEqualTo("/user"))
                .willReturn(aResponse()
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"id": 4242, "login": "new-dev", "name": "New Dev",
                                 "avatar_url": "https://avatars.example/4242", "email": "private@example.com"}
                                """)));
    }

    @Test
    void anonymousCallersGetAProblemNotARedirect() throws Exception {
        mvc.perform(MockMvcRequestBuilders.get("/api/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
                .andExpect(jsonPath("$.detail").value("Sign in with GitHub first."));
    }

    @Test
    void theCatalogueStaysOpen() throws Exception {
        mvc.perform(MockMvcRequestBuilders.get("/livez")).andExpect(status().isOk());
    }

    @Test
    void signInKeepsOnlyThePublicProfileAndNeverTheToken() throws Exception {
        Cookie session = signIn();

        mvc.perform(MockMvcRequestBuilders.get("/api/me").cookie(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.login").value("new-dev"))
                .andExpect(jsonPath("$.name").value("New Dev"))
                .andExpect(jsonPath("$.avatarUrl").value("https://avatars.example/4242"))
                .andExpect(jsonPath("$.email").doesNotExist());

        assertThat(jdbc.sql("SELECT login FROM app_user WHERE github_id = 4242").query(String.class).single())
                .isEqualTo("new-dev");
        assertThat(jdbc.sql("SELECT max_inactive_interval FROM spring_session").query(Integer.class).list())
                .containsOnly(30 * 24 * 3600);
        List<byte[]> stored = jdbc.sql("SELECT attribute_bytes FROM spring_session_attributes")
                .query(byte[].class)
                .list();
        assertThat(stored).isNotEmpty();
        for (byte[] bytes : stored) {
            String text = new String(bytes, StandardCharsets.ISO_8859_1);
            assertThat(text).doesNotContain(TOKEN).doesNotContain("private@example.com");
        }
    }

    @Test
    void signOutNeedsTheCsrfTokenAndEndsTheSession() throws Exception {
        Cookie session = signIn();

        mvc.perform(MockMvcRequestBuilders.post("/api/logout").cookie(session)).andExpect(status().isForbidden());

        MvcResult page = mvc.perform(MockMvcRequestBuilders.get("/api/me").cookie(session)).andReturn();
        Cookie xsrf = page.getResponse().getCookie("XSRF-TOKEN");
        assertThat(xsrf).isNotNull();
        MvcResult out = mvc.perform(MockMvcRequestBuilders.post("/api/logout")
                        .cookie(session, xsrf)
                        .header("X-XSRF-TOKEN", xsrf.getValue()))
                .andExpect(status().isNoContent())
                .andReturn();
        assertThat(out.getResponse().getCookie(SecurityConfig.HINT_COOKIE).getMaxAge()).isZero();

        mvc.perform(MockMvcRequestBuilders.get("/api/me").cookie(session)).andExpect(status().isUnauthorized());
    }

    @Test
    void aLongProfileStillSignsInAndTheSessionIsIndexedByGitHubId() throws Exception {
        gh.stubFor(get(urlPathEqualTo("/user"))
                .willReturn(aResponse()
                        .withHeader("Content-Type", "application/json")
                        .withBody("""
                                {"id": 4242, "login": "new-dev", "name": "%s",
                                 "avatar_url": "https://avatars.githubusercontent.com/u/4242?v=4&size=460&extra=%s"}
                                """.formatted("N".repeat(120), "x".repeat(80)))));
        Cookie session = signIn();

        mvc.perform(MockMvcRequestBuilders.get("/api/me").cookie(session)).andExpect(status().isOk());
        assertThat(jdbc.sql("SELECT principal_name FROM spring_session").query(String.class).list())
                .containsOnly("github:4242");
    }

    @Test
    void deleteMyDataRemovesTheAccountEverythingUnderItAndEverySession() throws Exception {
        Cookie session = signIn();
        Cookie secondDevice = signIn();
        jdbc.sql("""
                INSERT INTO tracked_pr (id, user_id, repo, number, title, url, state, draft, additions, deletions,
                                        changed_files, created_at, added_at, last_synced_at)
                VALUES (1, 4242, 'acme/Shop', 91, 't', 'https://github.com/acme/Shop/pull/91', 'OPEN', false,
                        1, 1, 1, now(), now(), now())
                """).update();
        jdbc.sql("""
                INSERT INTO review_explanation (tracked_pr_id, review_url, content_hash, prompt_version, status,
                                                explanation)
                VALUES (1, 'https://github.com/acme/Shop/pull/91#r1', 'h', 'review-1.1.0', 'ok', '{}')
                """).update();
        jdbc.sql("""
                INSERT INTO spring_session (primary_id, session_id, creation_time, last_access_time,
                                            max_inactive_interval, expiry_time, principal_name)
                VALUES ('00000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000008',
                        0, 0, 60, 9999999999999, 'github:7')
                """).update();

        MvcResult page = mvc.perform(MockMvcRequestBuilders.get("/api/me").cookie(session)).andReturn();
        Cookie xsrf = page.getResponse().getCookie("XSRF-TOKEN");
        mvc.perform(MockMvcRequestBuilders.delete("/api/me").cookie(session, xsrf))
                .andExpect(status().isForbidden());

        MvcResult deleted = mvc.perform(MockMvcRequestBuilders.delete("/api/me")
                        .cookie(session, xsrf)
                        .header("X-XSRF-TOKEN", xsrf.getValue()))
                .andExpect(status().isNoContent())
                .andReturn();
        assertThat(deleted.getResponse().getCookie(SecurityConfig.HINT_COOKIE).getMaxAge()).isZero();

        assertThat(jdbc.sql("SELECT count(*) FROM app_user").query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("SELECT count(*) FROM tracked_pr").query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("SELECT count(*) FROM review_explanation").query(Integer.class).single()).isZero();
        assertThat(jdbc.sql("SELECT principal_name FROM spring_session").query(String.class).list())
                .containsOnly("github:7");
        mvc.perform(MockMvcRequestBuilders.get("/api/me").cookie(session)).andExpect(status().isUnauthorized());
        mvc.perform(MockMvcRequestBuilders.get("/api/me").cookie(secondDevice)).andExpect(status().isUnauthorized());
    }

    @Test
    void aBadStateSendsTheUserBackWithAnError() throws Exception {
        mvc.perform(MockMvcRequestBuilders.get("/login/oauth2/code/github").param("code", "c").param("state", "forged"))
                .andExpect(status().is3xxRedirection())
                .andExpect(result -> assertThat(result.getResponse().getRedirectedUrl())
                        .isEqualTo("http://app.test/?login=failed"));
    }

    /** Runs the redirect to GitHub and the callback, and returns the session cookie. */
    private Cookie signIn() throws Exception {
        MvcResult start = mvc.perform(MockMvcRequestBuilders.get("/oauth2/authorization/github"))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        URI authorize = URI.create(start.getResponse().getRedirectedUrl());
        assertThat(authorize.toString()).startsWith(gh.baseUrl() + "/login/oauth/authorize");
        var query = UriComponentsBuilder.fromUri(authorize).build().getQueryParams();
        assertThat(query.getFirst("redirect_uri")).isEqualTo("http://app.test/login/oauth2/code/github");
        String scope = query.getFirst("scope");
        assertThat(scope == null || scope.isEmpty()).as("no OAuth scope, was %s", scope).isTrue();
        Cookie loginSession = start.getResponse().getCookie("fm_session");
        assertThat(loginSession).isNotNull();

        MvcResult callback = mvc.perform(MockMvcRequestBuilders.get("/login/oauth2/code/github")
                        .param("code", "the-code")
                        .param("state", java.net.URLDecoder.decode(query.getFirst("state"), StandardCharsets.UTF_8))
                        .cookie(loginSession))
                .andExpect(status().is3xxRedirection())
                .andReturn();
        assertThat(callback.getResponse().getRedirectedUrl()).isEqualTo("http://app.test/");
        Cookie hint = callback.getResponse().getCookie(SecurityConfig.HINT_COOKIE);
        assertThat(hint).isNotNull();
        assertThat(hint.isHttpOnly()).isFalse();
        Cookie session = callback.getResponse().getCookie("fm_session");
        assertThat(session).isNotNull();
        assertThat(session.isHttpOnly()).isTrue();
        assertThat(session.getMaxAge()).isEqualTo(30 * 24 * 3600); // survives a browser restart
        assertThat(hint.getMaxAge()).isEqualTo(session.getMaxAge());
        assertThat(session.getSecure()).isTrue();
        assertThat(hint.getSecure()).isTrue();
        assertThat(session.getValue()).isNotEqualTo(loginSession.getValue()); // new id after login
        return session;
    }
}
