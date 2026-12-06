# Technical Debt Management Strategy

## 1. Current state (baseline at Sprint 3)

Snapshot of the overall code on SonarQube Cloud:

| Metric | Value |
|---|---|
| Quality gate | Passed |
| Security | 10 open issues (rating C) |
| Reliability | 16 open issues (rating C) |
| Maintainability | 7 open issues (rating A) |
| Accepted issues | 0 |
| Coverage | 90.5% (on ~1k lines to cover) |
| Duplications | 2.1% (on ~12k lines) |
| Security hotspots | 0 |

The main weak points are the security and reliability ratings (C), driven by 26 open issues. After a first review, some of these issues appear to be false positives.

## 2. Code quality checks within sprint activities

- **Automatic analysis**: a GitHub Actions workflow runs the test suite with coverage and the SonarQube Cloud scan on every pull request and on every push to `main`.
- **Quality gate on every PR**: a pull request can be merged into `main` only if it passes the quality gate. The gate is evaluated on new code (default *Sonar way* conditions: no new reliability, security or maintainability issues above rating A, coverage on new code ≥ 80%, duplications on new code ≤ 3%, all new security hotspots reviewed). This prevents new technical debt from being introduced.
- **Code review**: each PR is reviewed by at least one other team member, who also checks the SonarQube Cloud report attached to the PR.
- **Definition of Done**: a user story is considered done only when all its PRs have passed the quality gate.
- **Retrospective**: at each sprint retrospective the team compares the metrics with the previous sprint (ratings, open issues, coverage, duplications).

## 3. Paying back technical debt

### Priorities
Existing issues are addressed in this order:
1. **Security** issues (currently 10), starting from the highest severity.
2. **Reliability** issues (currently 16), starting from the highest severity.
3. **Maintainability** issues (currently 7), giving precedence to files already modified for the stories of the current sprint.

Within the same category, issues with lower estimated remediation effort are handled first, so that the ratings improve with limited effort.

### False positives
Issues that, after review, turn out not to be real problems are marked as *False Positive* on SonarQube Cloud, with a short comment explaining the reason. The decision is checked by a second team member, so that real issues are not hidden.

### Workflow
- At sprint planning, open issues are triaged and grouped into TD tasks (by category or by file), which are added to the sprint backlog with an estimate and an assignee, like any other task.
- Each TD task is developed on its own branch (`td/<short-description>`) and merged through a PR, which must pass the quality gate like any other PR.
- TD fixes are not mixed with feature work, except for small fixes in files already being modified for a story.

### Time budget and internal organization
- **Sprint 3**: about **3 hours** is dedicated to TD payback, assigned to two team members (1h 30m each). Since the quality gate already prevents new debt, this time is used only for existing issues:
  - triage of the 33 open issues and marking of the false positives;
  - fixing the simplest security and reliability issues.
- Issues not solved in Sprint 3 remain in the backlog as TD tasks for the following sprint.
- **Following sprint**: the budget is reviewed at the sprint planning, based on the number of open issues and on their estimated remediation effort on SonarQube Cloud.

### Goal
Bring the security and reliability ratings from C to at least B by the end of Sprint 4, while keeping coverage above 80% and duplications below 3%.
