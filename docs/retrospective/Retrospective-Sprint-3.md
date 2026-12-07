# Retrospective - Sprint 3 (Team 01)

The retrospective should include _at least_ the following
sections:

- [process measures](#process-measures)
- [quality measures](#quality-measures)
- [general assessment](#assessment)

## PROCESS MEASURES

### Macro statistics

- Number of stories committed vs done : 7 vs 7
- Total points committed vs done : 23 vs 23
- Nr of hours planned vs spent (as a team) : 95h 45m vs 93h 35m

**Remember** a story is done ONLY if it fits the Definition of Done:

- Unit Tests passing
- Integration Tests passing
- Backend and frontend branches merged into main
- Code review completed
- UI implementation matches the Figma design
- Code present on VCS
- End-to-End tests performed

### Detailed statistics

| Story | # Tasks | Points | Hours est. | Hours actual |
| ----- | ------- | ------ | ---------- | ------------ |
| #0    | 8       | -      | 24h 15m    | 24h 15m      |
| MH-08 | 9       | 2      | 5h 30m     | 5h 20m       |
| MH-09 | 9       | 5      | 12h        | 11h          |
| MH-10 | 12      | 5      | 17h        | 16h 30m      |
| MH-11 | 8       | 2      | 8h 45m     | 9h           |
| MH-20 | 9       | 3      | 8h 45m     | 8h 50m       |
| MH-21 | 9       | 3      | 8h         | 7h 55m       |
| MH-22 | 11      | 3      | 11h 30m    | 10h 45m      |

- Hours per task <span style="color:red">per person</span> (average, standard deviation)

| Person           | Mean est. | StDev est. | Mean actual | StDev actual |
| ---------------- | --------- | ---------- | ----------- | ------------ |
| Turco Elisa      | 1h 03m    | 33m        | 1h 01m      | 35m          |
| Giusiano Luca    | 0h 57m    | 30m        | 0h 51m      | 30m          |
| Azizi Kamyar     | 1h 13m    | 40m        | 1h 13m      | 40m          |
| Nannucci Niccolò | 0h 53m    | 24m        | 0h 53m      | 24m          |
| Sharma Raghav    | 1h 05m    | 32m        | 1h 09m      | 39m          |
| Falorni Sara     | 0h 59m    | 32m        | 0h 55m      | 30m          |

- Total task estimation error ratio:

$$
  \frac{\sum_i estimation_{task_i}}{\sum_i spent_{task_i}} - 1 = 0.02
$$

## QUALITY MEASURES

- Unit Testing:
  - Total hours estimated: 7h 45m
  - Total hours spent: 7h 00m
  - Nr of automated unit test cases: 652
  - Coverage:
  
| File | % Stmts | % Branch | % Funcs | % Lines |
| --- | ---: | ---: | ---: | ---: |
| **All files** | **97.90** | **94.88** | **98.75** | **97.96** |
| **config** | **86.36** | **87.50** | **75.00** | **86.36** |
| &nbsp;&nbsp;mailer.js | 86.36 | 87.50 | 75.00 | 86.36 |
| **dao** | **97.97** | **95.02** | **99.15** | **98.08** |
| &nbsp;&nbsp;HikeDAO.js | 96.66 | 100.00 | 90.00 | 96.42 |
| &nbsp;&nbsp;ReservationDAO.js | 99.40 | 96.90 | 100.00 | 99.35 |
| &nbsp;&nbsp;SlotDAO.js | 100.00 | 98.36 | 100.00 | 100.00 |
| &nbsp;&nbsp;TableDAO.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;UserDAO.js | 92.52 | 86.44 | 100.00 | 93.33 |
| &nbsp;&nbsp;transaction.js | 100.00 | 100.00 | 100.00 | 100.00 |
| **middlewares** | **100.00** | **100.00** | **100.00** | **100.00** |
| &nbsp;&nbsp;auth.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;userRules.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;validateParams.js | 100.00 | 100.00 | 100.00 | 100.00 |
| **routes** | **97.74** | **94.14** | **98.48** | **97.70** |
| &nbsp;&nbsp;auth.js | 98.48 | 95.45 | 100.00 | 98.48 |
| &nbsp;&nbsp;hikerSearch.js | 86.36 | 60.00 | 85.71 | 83.33 |
| &nbsp;&nbsp;hikers.js | 91.66 | 100.00 | 100.00 | 91.66 |
| &nbsp;&nbsp;hikes.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;reservations.js | 97.00 | 94.73 | 100.00 | 96.95 |
| &nbsp;&nbsp;slots.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;tables.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;warden.js | 100.00 | 100.00 | 100.00 | 100.00 |
| **services** | **98.73** | **95.79** | **100.00** | **99.05** |
| &nbsp;&nbsp;hutTime.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;menuFormatter.js | 97.65 | 95.55 | 100.00 | 98.30 |
| &nbsp;&nbsp;passwordGenerator.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;passwordRecovery.js | 100.00 | 100.00 | 100.00 | 100.00 |
| &nbsp;&nbsp;reservationConfirmation.js | 100.00 | 92.85 | 100.00 | 100.00 |
| &nbsp;&nbsp;tableAssignment.js | 100.00 | 100.00 | 100.00 | 100.00 |

- Integration testing:
  - Total hours estimated: 7h 45m
  - Total hours spent: 6h 55m
- E2E testing:
  - Total hours estimated: 5h 15m
  - Total hours spent: 4h 55m
- Code review:
  - Total hours estimated: 12h 45m
  - Total hours spent: 12h 50m
- Technical Debt management:
  - Strategy adopted: We adopted SonarQube Cloud quality gates to prevent new technical debt and a prioritized backlog to resolve existing security, reliability and maintainability issues.
  - Total hours estimated at sprint planning: 3h
  - Total hours spent: 3h

## ASSESSMENT

- What caused your errors in estimation (if any)?
  -> Most of our estimation was accurate. We mainly had cases of overestimation, noticeably in tasks related to backend. We had three cases of underestimation, all in backend tasks as well. This was due to inconcurrent DB updates and backend logic writing.

- What lessons did you learn (both positive and negative) in this sprint?

1. Tasks are best done chronologically.
2. Any tasks which involve modifying/establishing business rules must be done first for a clean architecture
3. Better communication to avoid bottlenecks and blocking other tasks

- Which improvement goals set in the previous retrospective were you able to achieve?
  -> We were able to achieve the improvement goal set in the previous retrospective. We practiced better communication and major decisions were made as a team.
- Which ones you were not able to achieve? Why?
  -> We could practice swifter communication to complete blocking tasks as a priority

- Improvement goals for the next sprint and how to achieve them (technical tasks, team coordination, etc.)
  -> Streamlined flow of task completion
  We set internal deadlines for blocking tasks

- One thing you are proud of as a Team!!
  -> We incorporated better communication by talking about how to approach an issue. This resulted in a high quality output from the team
