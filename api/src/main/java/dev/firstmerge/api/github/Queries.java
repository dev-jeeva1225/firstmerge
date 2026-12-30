package dev.firstmerge.api.github;

/** GraphQL documents. Operation names are stable: tests match on them. */
public final class Queries {

    private Queries() {}

    public static final String REPO_ISSUES = """
            query RepoIssues($owner: String!, $name: String!, $labels: [String!], $after: String) {
              rateLimit { remaining resetAt }
              repository(owner: $owner, name: $name) {
                databaseId
                nameWithOwner
                description
                stargazerCount
                pushedAt
                isArchived
                defaultBranchRef { name }
                contributingRoot: object(expression: "HEAD:CONTRIBUTING.md") { id }
                contributingGithub: object(expression: "HEAD:.github/CONTRIBUTING.md") { id }
                contributingDocs: object(expression: "HEAD:docs/CONTRIBUTING.md") { id }
                issues(states: OPEN, labels: $labels, first: 50, after: $after,
                       orderBy: {field: UPDATED_AT, direction: DESC}) {
                  pageInfo { hasNextPage endCursor }
                  nodes {
                    databaseId
                    number
                    title
                    body
                    createdAt
                    updatedAt
                    labels(first: 10) { nodes { name } }
                    assignees(first: 3) { nodes { login } }
                    closedByPullRequestsReferences(first: 10) {
                      nodes { url state author { login } repository { databaseId } }
                    }
                    comments(last: 15) {
                      totalCount
                      nodes { url createdAt body authorAssociation author { login __typename } }
                    }
                  }
                }
              }
            }
            """;

    public static final String REPO_PULL_REQUESTS = """
            query RepoPullRequests($owner: String!, $name: String!, $after: String) {
              rateLimit { remaining resetAt }
              repository(owner: $owner, name: $name) {
                pullRequests(first: 50, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
                  pageInfo { hasNextPage endCursor }
                  nodes {
                    number
                    createdAt
                    updatedAt
                    mergedAt
                    closedAt
                    authorAssociation
                    author { login __typename }
                    comments(first: 20) { nodes { createdAt authorAssociation author { login __typename } } }
                    reviews(first: 20) { nodes { createdAt authorAssociation author { login __typename } } }
                  }
                }
              }
            }
            """;

    /**
     * Batched check: for each author, merged PRs in the repo before that author's own date
     * (yyyy-MM-dd). Built per call with aliases a0..aN in map order. Logins are validated by the
     * caller and the repo name comes from GitHub, so nothing untrusted reaches the query string.
     */
    public static String priorMerges(String repo, java.util.Map<String, String> beforeByLogin) {
        var sb = new StringBuilder("query PriorMerges {\n  rateLimit { remaining resetAt }\n");
        int i = 0;
        for (var e : beforeByLogin.entrySet()) {
            sb.append("  a").append(i++).append(": search(type: ISSUE, first: 0, query: \"repo:").append(repo)
                    .append(" is:pr is:merged author:").append(e.getKey()).append(" merged:<").append(e.getValue())
                    .append("\") { issueCount }\n");
        }
        return sb.append("}\n").toString();
    }

    /** One pull request, for PR tracking (Phase 4b). Reviews keep their text for the timeline. */
    public static final String PULL_REQUEST = """
            query PullRequest($owner: String!, $name: String!, $number: Int!) {
              rateLimit { remaining resetAt }
              repository(owner: $owner, name: $name) {
                nameWithOwner
                pullRequest(number: $number) {
                  number
                  title
                  url
                  state
                  isDraft
                  createdAt
                  mergedAt
                  closedAt
                  additions
                  deletions
                  changedFiles
                  reviewDecision
                  author { login }
                  mergedBy { login }
                  closingIssuesReferences(first: 1) { nodes { number } }
                  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
                  reviews(last: 20) {
                    nodes {
                      state
                      submittedAt
                      body
                      url
                      author { login }
                      comments(first: 10) { nodes { path line body url } }
                    }
                  }
                }
              }
            }
            """;
}
