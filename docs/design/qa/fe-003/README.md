# Visual QA - FE-003 (Overview, Campaigns, Campaign detail)

- Tool: Playwright (headless Chromium) against the Vite dev server with the MSW mock API.
- Viewports: 1440x900 and 1024x900 for all three screens, 390x844 for Overview.
- Horizontal page overflow measured with `scrollWidth - clientWidth`: 0 on every shot. Console errors: none.

| Screen                                                     | Shot                                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Overview                                                   | overview-1440.png, overview-1024.png, overview-390.png                           |
| Campaigns                                                  | campaigns-1440.png, campaigns-1024.png                                           |
| Campaign detail                                            | campaign-detail-1440.png, campaign-detail-1024.png                               |
| Recommendation (requested)                                 | campaign-detail-recommendation-1440.png, campaign-detail-recommendation-1024.png |
| Campaign detail without Evaluation (Pending, empty panels) | campaign-detail-learning-1440.png                                                |

## Defects found and fixed during the pass

| Severity | Where                | Evidence                                          | Fix                                                             |
| -------- | -------------------- | ------------------------------------------------- | --------------------------------------------------------------- |
| P1       | Campaigns 1024       | Gates column cut off the table edge               | Merged OS under Ad Platform and narrowed name and Label columns |
| P1       | Campaign detail      | Gate G2 showed raw `41820.5000 / 2500`            | Format Spend and Installs gates as USD and integers             |
| P2       | Overview 390         | Label changes table showed a clipped Level column | Hide Level and Date columns below sm, date moves under the name |
| P2       | Campaign detail 1024 | Creatives table Label column clipped              | Narrower name column below xl                                   |
| P2       | Velocity axis        | Tick labels `+0.0 pt`, `-1.0 pt`                  | Trim trailing zeros                                             |

## Not verified

- Table horizontal scroll on Campaigns at 1024 relies on the DataTable container; no shot at 390 (Campaigns is desktop and tablet only per spec 13).
- No assistive technology run. Charts expose a screen reader table alternative, checked by unit tests only.
- ROAS D7 and Velocity charts use mock data; shape against real data is unverified.
