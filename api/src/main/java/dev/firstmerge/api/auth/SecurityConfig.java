package dev.firstmerge.api.auth;

import dev.firstmerge.api.config.FirstMergeProperties;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClient;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizedClientRepository;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.session.web.http.CookieSerializer;
import org.springframework.session.web.http.DefaultCookieSerializer;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.authentication.logout.HttpStatusReturningLogoutSuccessHandler;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import tools.jackson.databind.json.JsonMapper;

/**
 * GitHub login (D22). Anonymous visitors never need the API (D11), so everything stays open
 * except {@code /api/me/**}. After GitHub confirms who the user is, the session keeps only a
 * {@link SessionUser}: the OAuth token is used once by Spring to read the profile and is
 * never saved, because PR data is public and read with the app's own token.
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication
class SecurityConfig {

    private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);

    /** Readable by the web app, holds no secret: it only says "call /api/me", so anonymous
     * visitors never wake the sleeping API to learn that they are not signed in. */
    static final String HINT_COOKIE = "fm_signed_in";

    static final String SESSION_COOKIE = "fm_session";

    private static final Duration SESSION = Duration.ofDays(30);

    /**
     * The session cookie, set explicitly: HttpOnly, SameSite=Lax and always Secure. Browsers
     * accept Secure cookies on http://localhost (Chrome 89+, Firefox 75+), so local dev needs
     * no switch, and production can never ship without the flag by mistake.
     */
    @Bean
    CookieSerializer sessionCookie(FirstMergeProperties props) {
        var cookie = new DefaultCookieSerializer();
        cookie.setCookieName(SESSION_COOKIE);
        cookie.setUseHttpOnlyCookie(true);
        cookie.setSameSite("Lax");
        cookie.setUseSecureCookie(true);
        cookie.setCookiePath("/");
        // Without a Max-Age the browser drops the cookie on close, and the 30-day session with it.
        cookie.setCookieMaxAge((int) SESSION.toSeconds());
        return cookie;
    }

    @Bean
    ClientRegistrationRepository clientRegistrations(FirstMergeProperties props) {
        var auth = props.auth();
        if (!auth.configured()) {
            log.warn("GitHub login is not configured (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET); sign-in will fail");
        }
        // Built by hand: CommonOAuth2Provider.GITHUB adds the read:user scope, and the builder
        // treats an empty scope list as "keep the default". No scope = public profile only.
        ClientRegistration github = ClientRegistration.withRegistrationId("github")
                .clientId(auth.configured() ? auth.clientId() : "not-configured")
                .clientSecret(auth.configured() ? auth.clientSecret() : "not-configured")
                .clientAuthenticationMethod(ClientAuthenticationMethod.CLIENT_SECRET_BASIC)
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .userNameAttributeName("id")
                .clientName("GitHub")
                .authorizationUri(auth.webUrl() + "/login/oauth/authorize")
                .tokenUri(auth.webUrl() + "/login/oauth/access_token")
                .userInfoUri(props.github().baseUrl() + "/user")
                .redirectUri(auth.publicUrl() + "/login/oauth2/code/{registrationId}")
                .build();
        return new InMemoryClientRegistrationRepository(github);
    }

    @Bean
    SecurityFilterChain securityFilterChain(
            HttpSecurity http, FirstMergeProperties props, UserDao users, JsonMapper json) {
        var auth = props.auth();
        SecurityContextRepository contexts = new HttpSessionSecurityContextRepository();
        http.securityContext(c -> c.securityContextRepository(contexts))
                .authorizeHttpRequests(a -> a.requestMatchers("/api/me", "/api/me/**")
                        .authenticated()
                        .anyRequest()
                        .permitAll())
                .oauth2Login(o -> o.authorizedClientRepository(new NotStored())
                        .successHandler((request, response, authentication) -> {
                            SessionUser user = toSessionUser((OAuth2User) authentication.getPrincipal());
                            users.upsert(user);
                            signIn(user, request, response, contexts);
                            response.addCookie(hint((int) SESSION.toSeconds()));
                            response.sendRedirect(auth.publicUrl() + "/");
                        })
                        .failureHandler((request, response, e) -> {
                            log.info("GitHub login failed: {}", e.getClass().getSimpleName());
                            response.sendRedirect(auth.publicUrl() + "/?login=failed");
                        }))
                .logout(l -> l.logoutRequestMatcher(PathPatternRequestMatcher.pathPattern(
                                org.springframework.http.HttpMethod.POST, "/api/logout"))
                        .logoutSuccessHandler(new HttpStatusReturningLogoutSuccessHandler(HttpStatus.NO_CONTENT))
                        .deleteCookies(SESSION_COOKIE)
                        .addLogoutHandler((request, response, a) ->
                                response.addCookie(hint(0))))
                // The SPA reads XSRF-TOKEN and sends it back as X-XSRF-TOKEN on every POST.
                .csrf(c -> c.spa())
                .exceptionHandling(e -> e.defaultAuthenticationEntryPointFor(
                        (request, response, ex) -> problem(response, json, HttpStatus.UNAUTHORIZED, "Sign in with GitHub first."),
                        PathPatternRequestMatcher.pathPattern("/api/**"))
                        .defaultAuthenticationEntryPointFor(
                                new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED), request -> true)
                        .accessDeniedHandler((request, response, ex) ->
                                problem(response, json, HttpStatus.FORBIDDEN, "Request refused. Reload the page and try again.")));
        return http.build();
    }

    static SessionUser toSessionUser(OAuth2User github) {
        Map<String, Object> a = github.getAttributes();
        Object id = a.get("id");
        Object login = a.get("login");
        if (!(id instanceof Number number) || !(login instanceof String name) || name.isBlank()) {
            throw new IllegalStateException("GitHub profile without id or login");
        }
        return new SessionUser(number.longValue(), name, text(a.get("name")), text(a.get("avatar_url")));
    }

    private static String text(Object value) {
        return value instanceof String s && !s.isBlank() ? s : null;
    }

    /** Replaces Spring's OAuth2 login token (which carries GitHub's attributes) with our small principal. */
    private static void signIn(
            SessionUser user, HttpServletRequest request, HttpServletResponse response, SecurityContextRepository contexts) {
        Authentication authentication = UsernamePasswordAuthenticationToken.authenticated(
                user, null, AuthorityUtils.createAuthorityList("ROLE_USER"));
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        contexts.saveContext(context, request, response);
    }

    private static Cookie hint(int maxAgeSeconds) {
        Cookie cookie = new Cookie(HINT_COOKIE, "1");
        cookie.setPath("/");
        cookie.setMaxAge(maxAgeSeconds);
        cookie.setSecure(true);
        cookie.setAttribute("SameSite", "Lax");
        return cookie;
    }

    private static void problem(HttpServletResponse response, JsonMapper json, HttpStatus status, String detail)
            throws IOException {
        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(response.getOutputStream(), ProblemDetail.forStatusAndDetail(status, detail));
    }

    /** Spring would keep the user's GitHub token in the session. We have no use for it. */
    private static final class NotStored implements OAuth2AuthorizedClientRepository {
        @Override
        public <T extends OAuth2AuthorizedClient> T loadAuthorizedClient(
                String id, Authentication principal, HttpServletRequest request) {
            return null;
        }

        @Override
        public void saveAuthorizedClient(
                OAuth2AuthorizedClient client, Authentication principal, HttpServletRequest request,
                HttpServletResponse response) {}

        @Override
        public void removeAuthorizedClient(
                String id, Authentication principal, HttpServletRequest request, HttpServletResponse response) {}
    }
}
