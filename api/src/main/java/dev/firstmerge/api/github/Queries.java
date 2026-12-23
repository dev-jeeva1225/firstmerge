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
                    comments(first: 5) { nodes { createdAt authorAssociation author { login __typename } } }
                    reviews(first: 5) { nodes { createdAt authorAssociation author { login __typename } } }
                  }
                }
              }
            }
            """;

    /**
     * Batched check: for each author, merged PRs in the repo before a date. Built per call with
     * aliases a0..aN; logins are validated before they reach the query string.
     */
    public static String priorMerges(String repo, java.util.List<String> logins, String beforeDate) {
        var sb = new StringBuilder("query PriorMerges {\n  rateLimit { remaining resetAt }\n");
        for (int i = 0; i < logins.size(); i++) {
            sb.append("  a").append(i).append(": search(type: ISSUE, first: 0, query: \"repo:").append(repo)
                    .append(" is:pr is:merged author:").append(logins.get(i)).append(" merged:<").append(beforeDate)
                    .append("\") { issueCount }\n");
        }
        return sb.append("}\n").toString();
    }
}
