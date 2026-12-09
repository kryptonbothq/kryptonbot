// Krypton fork, November 2026: GitHub skills for GitHub's official MCP server
// (api.githubcopilot.com), connected in Integrations. Our own text; every tool name comes from the
// server's tool list (github/github-mcp-server README), kept in GITHUB_MCP_TOOL_NAMES below and
// checked by github-skills.test.ts. Descriptions stay within the / picker's 72 characters.
type GitHubSkill = { name: string; description: string; body: string };

const NEEDS_GITHUB =
  "Needs GitHub connected in Integrations. If the GitHub tools are missing, say so and ask the user to connect GitHub there first.";

/** GitHub MCP tool names (and the method values of issue_read, pull_request_read, actions_list). */
export const GITHUB_MCP_TOOL_NAMES: readonly string[] = [
  "actions_get",
  "actions_list",
  "actions_run_trigger",
  "add_comment_to_pending_review",
  "add_issue_comment",
  "add_reply_to_pull_request_comment",
  "assign_copilot_to_issue",
  "assign_copilot_to_issue_with_intent",
  "create_branch",
  "create_gist",
  "create_or_update_file",
  "create_pull_request",
  "create_pull_request_with_copilot",
  "create_repository",
  "create_repository_ruleset",
  "custom_properties_read",
  "custom_properties_write",
  "delete_file",
  "delete_repository",
  "discussion_comment_write",
  "dismiss_notification",
  "fork_repository",
  "get_check_runs",
  "get_code_quality_finding",
  "get_code_scanning_alert",
  "get_comments",
  "get_commit",
  "get_copilot_space",
  "get_dependabot_alert",
  "get_diff",
  "get_discussion",
  "get_discussion_comments",
  "get_file_contents",
  "get_files",
  "get_gist",
  "get_global_security_advisory",
  "get_job_logs",
  "get_label",
  "get_latest_release",
  "get_me",
  "get_notification_details",
  "get_release_by_tag",
  "get_repository_tree",
  "get_secret_scanning_alert",
  "get_status",
  "get_tag",
  "get_team_members",
  "get_teams",
  "github_support_docs_search",
  "issue_read",
  "issue_write",
  "label_write",
  "list_branches",
  "list_code_scanning_alerts",
  "list_commits",
  "list_copilot_spaces",
  "list_dependabot_alerts",
  "list_discussion_categories",
  "list_discussions",
  "list_gists",
  "list_global_security_advisories",
  "list_issue_fields",
  "list_issue_types",
  "list_issues",
  "list_label",
  "list_notifications",
  "list_org_repository_security_advisories",
  "list_pull_requests",
  "list_releases",
  "list_repository_collaborators",
  "list_repository_security_advisories",
  "list_secret_scanning_alerts",
  "list_starred_repositories",
  "list_tags",
  "list_workflow_runs",
  "manage_notification_subscription",
  "manage_repository_notification_subscription",
  "mark_all_notifications_read",
  "merge_pull_request",
  "projects_get",
  "projects_list",
  "projects_write",
  "pull_request_read",
  "pull_request_review_write",
  "push_files",
  "repository_ruleset_read",
  "request_copilot_review",
  "search_code",
  "search_commits",
  "search_issues",
  "search_orgs",
  "search_pull_requests",
  "search_repositories",
  "search_users",
  "star_repository",
  "sub_issue_write",
  "ui_get",
  "unstar_repository",
  "update_gist",
  "update_issue_comment",
  "update_pull_request",
  "update_pull_request_branch"
];

export const GITHUB_SKILLS = [
  {
    name: "github-triage-issues",
    description: "Triage a GitHub repo's open issues: type, labels, duplicates, priority.",
    body: `${NEEDS_GITHUB}

1. Ask which repository (owner/name) if the user did not say; get_me names the signed-in account.
2. list_issues with state OPEN for the repository, newest first, created in the last 14 days unless the user wants another window.
3. issue_read with method get for anything the title does not make clear (get_comments when the discussion matters).
4. list_label for the labels the repository already uses. search_issues with the key words of each title (repo:owner/name) to spot duplicates.
5. For each issue: type (bug, feature, question, docs), suggested labels from the existing ones, priority, possible duplicate with its number.
6. Show the list. Only after the user approves: issue_write with method update to add the labels, add_issue_comment for a short reply or a duplicate note.

Never close an issue unless the user asks for that issue. On a read-only connection the write tools are missing: show the list only.`,
  },
  {
    name: "github-review-pull-request",
    description: "Review a GitHub pull request: changes, risks, tests, CI, line comments.",
    body: `${NEEDS_GITHUB}

1. pull_request_read with method get for the title, description, author and base branch.
2. pull_request_read with get_files, then get_diff. On a very large diff, review the files that matter most first and say what you skipped.
3. get_file_contents for the surrounding code when a change cannot be judged from the diff alone.
4. pull_request_read with get_check_runs and get_status for CI.
5. Write the review: a summary, risks (bugs, security, breaking changes, performance), missing tests, and suggestions with file and line.
6. Post it only when the user asks: pull_request_review_write with method create, the review as body and event COMMENT. Use APPROVE or REQUEST_CHANGES only when the user says so.`,
  },
  {
    name: "github-release-notes",
    description: "Draft release notes from commits and merged PRs since the last release.",
    body: `${NEEDS_GITHUB}

1. get_latest_release for the last release (list_releases when the user names another; list_tags when the repository has no releases).
2. list_commits on the default branch since that release's date.
3. search_pull_requests with "repo:owner/name is:pr is:merged merged:>DATE" for titles, numbers and authors.
4. Group the changes: new features, fixes, improvements, breaking changes, other. One line each with the pull request number and author. Skip merge and version-bump commits.
5. Suggest the next version number (semantic versioning: breaking changes are a major, features a minor, fixes a patch) and show the notes in Markdown.

Never create a release or a tag: the user publishes it.`,
  },
  {
    name: "github-daily-repo-summary",
    description: "Daily GitHub repo summary: issues, PRs, failed runs, what needs you.",
    body: `${NEEDS_GITHUB}

Read only.

1. The repository from the user (ask if unknown). The window is the last 24 hours.
2. list_issues with since set to 24 hours ago; list_pull_requests with state open; search_pull_requests for pull requests merged in the window.
3. list_commits on the default branch since 24 hours ago.
4. actions_list with method list_workflow_runs, and keep the failed runs in the window.
5. list_notifications for review requests and mentions of the user.
6. Write the summary: new issues, pull requests opened and merged, failed runs (workflow and branch), and what needs the user (reviews requested, mentions).

Keep it under 15 lines, links as issue or pull request numbers.`,
  },
  {
    name: "github-fix-issue",
    description: "Fix a bug from a GitHub issue on a new branch and open a pull request.",
    body: `${NEEDS_GITHUB}

1. issue_read with method get, then get_comments: the bug, the steps to reproduce, the expected behaviour.
2. search_code (repo:owner/name with error messages, function names, key words) and get_file_contents to find the cause. Explain the cause and the planned change before changing anything; stop here if the user only wanted a diagnosis.
3. list_branches for the default branch, then create_branch named fix/issue-NUMBER-short-name from it.
4. create_or_update_file for each changed file on that branch, with the file's current sha from get_file_contents (push_files for several files in one commit). Keep the change small, and add or update a test when the repository has tests.
5. create_pull_request from the new branch to the default branch: a clear title, and a body with the cause, the change and "Fixes #NUMBER".
6. add_issue_comment on the issue with the pull request link.

Never push to the default branch and never merge the pull request. On a read-only connection the write tools are missing: give the diagnosis and the proposed diff instead.`,
  },
] as const satisfies readonly GitHubSkill[];
