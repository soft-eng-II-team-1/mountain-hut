RETROSPECTIVE - Sprint 3 (Team 1)
=====================================

The retrospective should include _at least_ the following
sections:

- [process measures](#process-measures)
- [quality measures](#quality-measures)
- [general assessment](#assessment)

## PROCESS MEASURES 

### Macro statistics

- Number of stories committed vs done :
- Total points committed vs done :
- Nr of hours planned vs spent (as a team) :

**Remember**  a story is done ONLY if it fits the Definition of Done:
 
- Unit Tests passing
- Code review completed
- Code present on VCS
- End-to-End tests performed

> Please refine your DoD 

### Detailed statistics

| Story  | # Tasks | Points | Hours est. | Hours actual |
|--------|---------|--------|------------|--------------|
| _#0_   |         |    -   |            |              |
| n      |         |        |            |              |
   

> place technical tasks corresponding to story `#0` and leave out story points (not applicable in this case)

- Hours per task <span style="color:red">per person</span> (average, standard deviation)
- Total task estimation error ratio: sum of total hours estimation / sum of total hours spent -1

  
## QUALITY MEASURES 

- Unit Testing:
  - Total hours estimated: 7h 45m
  - Total hours spent: 7h 00m
  - Nr of automated unit test cases: 
  - Coverage:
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
  - Total hours estimated at sprint planning: 95h 45m
  - Total hours spent: 84h 35m
  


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

> Propose one or two

- One thing you are proud of as a Team!!
-> We incorporated better communication by talking about how to approach an issue. This resulted in a high quality output from the team