package dev.firstmerge.api.track;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.github.tomakehurst.wiremock.client.WireMock;
import com.github.tomakehurst.wiremock.junit5.WireMockExtension;
import dev.firstmerge.api.TestcontainersConfig;
import dev.firstmerge.api.auth.SessionUser;
import dev.firstmerge.api.auth.UserDao;
import dev.firstmerge.api.limit.RateLimiter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

/** PR tracking against a fake GitHub: add, validate, refresh, stop, and the track job. */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfig.class)
class TrackIntegrationTest {

    @RegisterExtension
    static WireMockExtension gh = WireMockExtension.newInstance().options(wireMockConfig().dynamicPort()).build();

    @DynamicPropertySource
    static void github(DynamicPropertyRegistry registry) {
        registry.add("firstmerge.github.base-url", gh::baseUrl);
        registry.add("firstmerge.github.token", () -> "test-token");
    }

    static final SessionUser DEV = new SessionUser(4242, "new-dev", "New Dev", null);
    static final SessionUser OTHER = new SessionUser(7, "someone-else", null, null);

    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    UserDao users;

    @Autowired
    TrackService track;

    @Autowired
    RateLimiter limiter;

    @BeforeEach
    void reset() {
        jdbc.sql("TRUNCATE repo, app_user CASCADE").update();
        jdbc.sql("""
                INSERT INTO repo (id, full_name, stack) VALUES (1, 'acme/Shop', '{Java}')
                """).update();
        users.upsert(DEV);
        users.upsert(OTHER);
        gh.resetAll();
        limiter.clear();
        githubReturns(pr("OPEN", "new-dev", "null", review("CHANGES_REQUESTED", "maint", "Please add a test.")));
    }

    static RequestPostProcessor as(SessionUser user) {
        return authentication(UsernamePasswordAuthenticationToken.authenticated(
                user, null, AuthorityUtils.createAuthorityList("ROLE_USER")));
    }

    static String review(String state, String author, String body) {
        return """
                {"state": "%s", "submittedAt": "2026-12-22T10:00:00Z", "body": "%s",
                 "url": "https://github.com/acme/Shop/pull/91#pullrequestreview-1", "author": {"login": "%s"},
                 "comments": {"nodes": [{"path": "src/Order.java", "line": 12, "body": "Use @Min here.",
                   "url": "https://github.com/acme/Shop/pull/91#discussion_r1"}]}}
                """.formatted(state, body, author);
    }

    static String pr(String state, String author, String mergedAt, String... reviews) {
        return """
                {"data": {"rateLimit": {"remaining": 4900, "resetAt": "2026-12-23T01:00:00Z"},
                 "repository": {"nameWithOwner": "acme/Shop", "pullRequest": {
                   "number": 91, "title": "Return 400 for a negative quantity",
                   "url": "https://github.com/acme/Shop/pull/91", "state": "%s", "isDraft": false,
                   "createdAt": "2026-12-21T09:00:00Z", "mergedAt": %s, "closedAt": null,
                   "additions": 42, "deletions": 3, "changedFiles": 3, "reviewDecision": "CHANGES_REQUESTED",
                   "author": {"login": "%s"}, "mergedBy": null,
                   "closingIssuesReferences": {"nodes": [{"number": 88}]},
                   "commits": {"nodes": [{"commit": {"statusCheckRollup": {"state": "SUCCESS"}}}]},
                   "reviews": {"nodes": [%s]}}}}}
                """.formatted(state, mergedAt, author, String.join(",", reviews));
    }

    static void githubReturns(String body) {
        gh.stubFor(WireMock.post(urlEqualTo("/graphql"))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(body)));
    }

    void add(String url, SessionUser user, int expected) throws Exception {
        mvc.perform(post("/api/me/prs").with(as(user)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\": \"" + url + "\"}"))
                .andExpect(status().is(expected));
    }

    @Test
    void addsTheUsersOwnPrWithItsReviews() throws Exception {
        mvc.perform(post("/api/me/prs").with(as(DEV)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\": \"https://github.com/acme/shop/pull/91/files\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.repo").value("acme/Shop"))
                .andExpect(jsonPath("$.state").value("OPEN"))
                .andExpect(jsonPath("$.checks").value("SUCCESS"))
                .andExpect(jsonPath("$.issueNumber").value(88))
                .andExpect(jsonPath("$.reviews[0].author").value("maint"))
                .andExpect(jsonPath("$.reviews[0].body").value("Please add a test."))
                .andExpect(jsonPath("$.reviews[0].comments[0].path").value("src/Order.java"));
        gh.verify(postRequestedFor(urlEqualTo("/graphql"))
                .withRequestBody(matchingJsonPath("$.variables.number", WireMock.equalTo("91"))));

        mvc.perform(get("/api/me/prs").with(as(DEV)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].title").value("Return 400 for a negative quantity"));
        // Another user sees nothing of it.
        mvc.perform(get("/api/me/prs").with(as(OTHER))).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void refusesLinksItShouldNotFollow() throws Exception {
        add("https://evil.example/acme/shop/pull/91", DEV, 400);
        add("https://github.com/acme/shop/issues/91", DEV, 400);
        add("https://github.com/someone/unlisted/pull/1", DEV, 400);
        add("https://github.com/acme/shop/pull/91", OTHER, 403); // not their PR
        gh.verify(1, postRequestedFor(urlEqualTo("/graphql"))); // only the last one reached GitHub

        githubReturns("""
                {"data": {"rateLimit": {"remaining": 4900, "resetAt": "2026-12-23T01:00:00Z"},
                 "repository": {"nameWithOwner": "acme/Shop", "pullRequest": null}}}
                """);
        add("https://github.com/acme/shop/pull/999", DEV, 404);
    }

    @Test
    void needsSignInAndTheCsrfToken() throws Exception {
        mvc.perform(get("/api/me/prs")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/me/prs").with(as(DEV))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\": \"https://github.com/acme/shop/pull/91\"}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void capsTheNumberOfTrackedPrs() throws Exception {
        for (int i = 1; i <= TrackService.MAX_PER_USER; i++) {
            jdbc.sql("""
                    INSERT INTO tracked_pr (user_id, repo, number, title, url, state, draft, additions, deletions,
                        changed_files, created_at, added_at, last_synced_at)
                    VALUES (4242, 'acme/Shop', :n, 't', 'u', 'OPEN', false, 0, 0, 0, now(), now(), now())
                    """).param("n", 1000 + i).update();
        }
        add("https://github.com/acme/shop/pull/91", DEV, 409);
    }

    @Test
    void refreshIsThrottledAndStopRemoves() throws Exception {
        add("https://github.com/acme/shop/pull/91", DEV, 201);
        long id = jdbc.sql("SELECT id FROM tracked_pr").query(Long.class).single();
        githubReturns(pr("MERGED", "new-dev", "\"2026-12-23T00:00:00Z\""));

        // Synced a moment ago (the test clock is fixed), so no second GitHub call.
        mvc.perform(post("/api/me/prs/" + id + "/refresh").with(as(DEV)).with(csrf()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("OPEN"));
        gh.verify(1, postRequestedFor(urlEqualTo("/graphql")));

        mvc.perform(delete("/api/me/prs/" + id).with(as(OTHER)).with(csrf())).andExpect(status().isNotFound());
        mvc.perform(delete("/api/me/prs/" + id).with(as(DEV)).with(csrf())).andExpect(status().isNoContent());
        assertThat(jdbc.sql("SELECT count(*) FROM tracked_pr").query(Integer.class).single()).isZero();
    }

    @Test
    void prsInAnOptedOutRepoAreNeverFetchedAgain() throws Exception {
        add("https://github.com/acme/shop/pull/91", DEV, 201);
        long id = jdbc.sql("SELECT id FROM tracked_pr").query(Long.class).single();
        jdbc.sql("UPDATE tracked_pr SET last_synced_at = last_synced_at - INTERVAL '2 hours'").update();
        jdbc.sql("UPDATE repo SET opted_out = TRUE").update();
        gh.resetRequests();

        assertThat(track.refreshOpen(10)).isZero();
        mvc.perform(post("/api/me/prs/" + id + "/refresh").with(as(DEV)).with(csrf())).andExpect(status().isOk());
        gh.verify(0, postRequestedFor(urlEqualTo("/graphql")));
    }

    @Test
    void theTrackJobRefreshesStaleOpenPrs() throws Exception {
        add("https://github.com/acme/shop/pull/91", DEV, 201);
        jdbc.sql("UPDATE tracked_pr SET last_synced_at = last_synced_at - INTERVAL '2 hours'").update();
        githubReturns(pr("MERGED", "new-dev", "\"2026-12-23T00:00:00Z\""));

        assertThat(track.refreshOpen(10)).isEqualTo(1);
        assertThat(jdbc.sql("SELECT state FROM tracked_pr").query(String.class).single()).isEqualTo("MERGED");
        assertThat(track.refreshOpen(10)).isZero(); // merged PRs are not refreshed again
    }

    @Test
    void theTrackJobStopsWhenGitHubsRateLimitIsLow() throws Exception {
        add("https://github.com/acme/shop/pull/91", DEV, 201);
        jdbc.sql("""
                INSERT INTO tracked_pr (user_id, repo, number, title, url, state, draft, additions, deletions,
                    changed_files, created_at, added_at, last_synced_at)
                VALUES (4242, 'acme/Shop', 92, 't', 'u', 'OPEN', false, 0, 0, 0, now(), now(), now())
                """).update();
        jdbc.sql("UPDATE tracked_pr SET last_synced_at = last_synced_at - INTERVAL '2 hours'").update();
        gh.resetAll();
        githubReturns(pr("OPEN", "new-dev", "null").replace("\"remaining\": 4900", "\"remaining\": 10"));

        assertThat(track.refreshOpen(10)).isZero();
        gh.verify(1, postRequestedFor(urlEqualTo("/graphql"))); // stopped after the first refusal
    }

    @Test
    void reviewsCarryTheirStoredExplanation() throws Exception {
        add("https://github.com/acme/shop/pull/91", DEV, 201);
        long id = jdbc.sql("SELECT id FROM tracked_pr").query(Long.class).single();
        String reviewUrl = "https://github.com/acme/Shop/pull/91#pullrequestreview-1";
        jdbc.sql("""
                INSERT INTO review_explanation (tracked_pr_id, review_url, content_hash, prompt_version, status,
                    explanation)
                VALUES (:id, :url, 'h', 'review-1.0.0', 'ok', CAST(:e AS jsonb))
                """)
                .param("id", id)
                .param("url", reviewUrl)
                .param("e", """
                        {"summary": "They want a test.", "actions": [{"text": "Add a test.", "comment": 1}]}
                        """)
                .update();

        mvc.perform(get("/api/me/prs").with(as(DEV)))
                .andExpect(jsonPath("$[0].reviews[0].explanation.summary").value("They want a test."))
                .andExpect(jsonPath("$[0].reviews[0].explanation.actions[0].comment").value(1));

        // A failed attempt is never shown, and the explanation is not written into the stored review.
        jdbc.sql("UPDATE review_explanation SET status = 'failed', explanation = NULL").update();
        mvc.perform(get("/api/me/prs").with(as(DEV)))
                .andExpect(jsonPath("$[0].reviews[0].body").value("Please add a test."))
                .andExpect(jsonPath("$[0].reviews[0].explanation").doesNotExist());
        assertThat(jdbc.sql("SELECT reviews::text FROM tracked_pr").query(String.class).single())
                .doesNotContain("explanation");

        // Stopping tracking removes the explanations too.
        mvc.perform(delete("/api/me/prs/" + id).with(as(DEV)).with(csrf())).andExpect(status().isNoContent());
        assertThat(jdbc.sql("SELECT count(*) FROM review_explanation").query(Integer.class).single()).isZero();
    }
}
