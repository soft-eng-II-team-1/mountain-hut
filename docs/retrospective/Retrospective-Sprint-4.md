TEMPLATE FOR RETROSPECTIVE (Team 01)
=====================================

The retrospective should include _at least_ the following
sections:

- [process measures](#process-measures)
- [quality measures](#quality-measures)
- [general assessment](#assessment)

## PROCESS MEASURES 

### Macro statistics

- Number of stories committed vs done : 6 vs 6
- Total points committed vs done : 29 vs 29
- Nr of hours planned vs spent (as a team) : 95h vs 91h 25m

**Remember** a story is done ONLY if it fits the Definition of Done:

- Unit Tests passing
- Integration Tests passing
- Backend and frontend branches merged into main
- Code review completed
- UI implementation matches the Figma design
- Code present on VCS
- End-to-End tests performed

### Detailed statistics

| Story  | # Tasks | Points | Hours est. | Hours actual |
|--------|---------|--------|------------|--------------|
| _#0_   | 8       | -      | 26h 30m    | 26h          |
| MH-12  | 8       | 5      | 9h 45m     | 8h 40m       |
| MH-24  | 11      | 5      | 14h 30m    | 13h 55m      |
| MH-23  | 8       | 5      | 9h         | 8h 30m       |
| MH-13  | 12      | 8      | 18h        | 17h 50m      |
| MH-14  | 6       | 3      | 7h         | 7h 30m       |
| MH-25  | 8       | 3      | 10h 15m    | 9h           |

- Hours per task <span style="color:red">per person</span> (average, standard deviation)

| Person           | Mean est. | StDev est. | Mean actual | StDev actual |
| ---------------- | --------- | ---------- | ----------- | ------------ |
| Turco Elisa      | 1h 04m    | 29m        | 0h 59m      | 25m          |
| Giusiano Luca    | 1h 14m    | 34m        | 1h 17m      | 45m          |
| Azizi Kamyar     | 1h 14m    | 34m        | 1h 12m      | 33m          |
| Nannucci Niccolò | 1h 09m    | 28m        | 1h 09m      | 28m          |
| Sharma Raghav    | 1h 18m    | 35m        | 1h 04m      | 32m          |
| Falorni Sara     | 1h 12m    | 30m        | 1h 12m      | 32m          |

- Total task estimation error ratio:

$$
  \frac{\sum_i estimation_{task_i}}{\sum_i spent_{task_i}} - 1 = 0.04 = 4\%
$$
  
## QUALITY MEASURES 

- Unit Testing:
  - Total hours estimated: 7h
  - Total hours spent: 8h 15m
  - Nr of automated unit test cases: 877
  - Coverage ([full coverage data](Coverage-Sprint-4.md))
  
  | % Stmts | % Branch | % Funcs | % Lines |
  |---------|----------|---------|---------|
  | 94.36   | 90.48    | 93.8    | 94.52   |

- Integration testing:
  - Total hours estimated: 7h 15m
  - Total hours spent: 7h 20m
- E2E testing:
  - Total hours estimated: 5h 30m
  - Total hours spent: 5h 15m
- Code review: 
  - Total hours estimated: 13h 15m
  - Total hours spent: 13h 15m
- Technical Debt management:
  - Strategy adopted (summary): we adopted SonarQube Cloud quality gates to prevent new technical debt and a prioritized backlog to resolve existing security, reliability and maintainability issues.
  - Total hours estimated at sprint planning: 3h
  - Total hours spent: 3h

## ASSESSMENT

- What caused your errors in estimation (if any)?
  - Overall, our estimations were quite accurate. The main overestimation was the backend logic (-2h 15m in total).

- What lessons did you learn (both positive and negative) in this sprint?
  - Backend tasks should be completed earlier so that frontend work can start sooner.
  - Code reviews are important, especially for backend changes, because they can identify problems before frontend work continues.

- Which improvement goals set in the previous retrospective were you able to achieve?
  - We managed to complete tasks in a more organized way.
  - The team's workflow improved compared with previous sprints, partly thanks to setting internal deadlines.
  
- Which ones you were not able to achieve? Why?
  - None, we achieved all the goals set in the previous retrospective.

- Improvement goals for the next sprint and how to achieve them (technical tasks, team coordination, etc.)
  - Keep code reviews timely and focused.
  - Integrate and test features continuously, connecting frontend and backend incrementally.

- One thing you are proud of as a Team!!
  - We improved the efficiency of the team step by step during the sprints.