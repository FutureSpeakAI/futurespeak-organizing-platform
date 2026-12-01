# Verification record

## What was actually exercised

- 54 API/integration regressions passed with zero failures/skips. These use isolated accounts/records, current-role and session-MFA checks, negative authorization/privacy requests, real database persistence, safe upload handling, and controlled database-lock interleavings. The expanded MFA test includes challenged sign-in, single-use backup codes, older/simultaneous sessions, demotion and authenticator reset; the immutable-upload test replaces staging bytes while finalization demonstrably waits on a database lock.
- 100 browser checks passed with zero browser exceptions and zero axe findings on five sampled public/authenticated routes. Representative public/member/staff pages were checked at 320, 390, 768, 1024 and 1440 CSS pixels, with long content and locally contained tables.
- 14 additional focused browser checks passed with zero browser exceptions: public diagnostics, native keyboard filters, canonical discussion destinations/Back, unsent draft recovery, disabled support and explicitly labelled configured-state fixtures, real staff MFA, the complete mobile editorial lifecycle, event instants/captions/calendar and administration at all five widths. Provider-ready/failure fixtures are not real sandbox provider verification.
- 48 pure timezone checks passed across UTC, Tokyo and Los Angeles process timezones, including DST gaps/folds and day boundaries. A UTC browser also saved and reloaded an America/New_York event at the intended wall time, and a nonexistent daylight-saving time was rejected before any save request. Focused browser checks compare an unchanged seeded event plus an actual DST-fold record in Tokyo and Los Angeles; outgoing Share/Copy caption payloads use the event's zone.
- Independent public-journey review operated contributor draft/submission/editor review/publication, report/hide/appeal/restoration, scoped organizer roster/task confirmation, owner advertising create/edit/approval/render/expiry, clipboard/share download, and genuinely earned volunteer recognition. Its recognition-privacy finding was fixed and independently retested with real opt-in/out and anonymous retrieval.
- Independent design review sampled anonymous layouts, contrast, semantics, keyboard skip/menu behavior, reduced motion and long organization names. Independent security review identified consequential privacy/concurrency/publishing defects, then rechecked the corrections. Its last PASS was bounded contract clearance, not a security certification.
- The final generic export passed 20 independent Node/PostgreSQL/startup/worker/local-SMTP/backup/restore checks, including its anonymous source/license offer, production missing-content recovery and the real HTTP Stripe webhook pipeline with synthetic signatures. The focused 14-check browser suite also passed against this production-mode server and isolated database. Forged payment input was rejected, one valid synthetic event was reconciled once, and its replay did not duplicate credit. This was a disposable database with a nonfunctional fixture API key, not a real processor transaction or live Checkout test.
- Dependency audit, static analysis and privacy/dataflow scans reported no findings after patching a build-only selector-parser advisory. These are automated snapshots, not proof that no vulnerability exists.
- A subsequent independent code critic found the event-caption formatter had escaped the list/detail correction. The implementer fixed it and added two-zone browser payload checks. That critic did not independently operate accounts or certify the subsequent fix. [REVIEW-REGRESSIONS.md](REVIEW-REGRESSIONS.md) records findings, reproduction, state coverage and limitations.

The first required browser milestone passed: homepage → persisted published demonstration article → real local registration → posted comment → the same comment after reload and in a second session.

## Dimension-by-dimension assessment

Numbers below are reviewer judgments, not computed test totals. The independent design reviewer explicitly described its decimal scores as subjective, not calibrated grades, and reported no further reproducible design defect within its final bounded scope. The functional 9s are the implementing reviewer's assessment of tested central journeys—not independent certifications or exhaustive interaction coverage. Blocked/unverified areas are not passing scores.

| Dimension | Current assessment | Evidence and limits |
|---|---|---|
| Brand identity / visual system | 8.6/10, independent bounded design judgment | Responsive editorial system and contained configurable mark; final organization artwork remains operator-owned |
| Public navigation / reading | 8.7/10, independent bounded design judgment | Lead hierarchy, readable articles, sources/corrections, search, sharing, persistent conversation; not every content permutation checked |
| Community discussions | 9/10, scoped functional judgment | Real comments/two sessions, reply/edit/topology, reactions/save/follow/mute/report, moderation and persistence; not every state/browser combination |
| Profiles / achievements | 9/10, scoped functional judgment | Genuine onboarding/volunteer events, duplicate prevention/revocation, explicit public-consent history, privacy opt-in/out independently retested |
| Organizing / events / volunteering | 9/10, scoped functional judgment | Scoped rosters, capacity/waitlist/cancel, commitments, actual organizer confirmation, controlled cancellation/release races and timezone UI |
| Authentication / account management | Blocked for live identity/mail-provider verification | Local password/TOTP/sessions/recovery/export/deletion and isolated secure activation verified; each operator's activation and actual OAuth/mail connection remain separate gates |
| Overall administration | 9/10 for tested queues, not operator access clearance | Ten role-scoped areas, saved forms and truthful failures; every installation requires secure operator activation and its own MFA account |
| Editorial workflow | 9/10, scoped functional judgment | Member submission/review/publish in browser; optimistic conflicts, revisions/media recovery, scheduling worker and moderation-preserving restoration |
| Moderation / spam | 9/10, scoped functional judgment | Human report/appeal/restoration, role boundaries, throttles/probation/duplicate/link restrictions and no report-count removal |
| Payments | Blocked for real sandbox Checkout/portal/provider verification | Signature/reconciliation/replay/refund ledger tests; synthetic HTTP protocol testing is not a processor-confirmed payment |
| Social / newsletter | Blocked for live accounts/permissions/sending | All six actual adapter functions tested with injected HTTP responses, frozen queue/version/timestamp contracts; real loopback SMTP consent/unsubscribe/dispatch/uncertainty tests; no outside delivery |
| Advertising | 9/10, scoped functional judgment | Actual owner CRUD/approval/label/alt/link/expiry/impression journey; browser creative intercepted locally; separate upload/storage tests |
| Privacy / authorization | 9/10, scoped functional judgment, no security certification | Negative member/moderator/organizer requests, demotion/session proof, private media/history, consent, deletion retention and scan/review results |
| Mobile / tablet responsiveness | 8.6/10, independent bounded design judgment | Five widths, long content, wrap/local scrolling, long-name regression; not every device |
| Accessibility | Unverified conformance; independent confidence judgment 7.6/10 | Sampled axe/contrast/semantics/keyboard/reduced motion passed; actual zoom/text enlargement, manual assistive technology and all dialog focus tasks remain unverified |
| Recovery / reliability | 9/10 for representative tested journeys | Expired-session draft return, server retry, save validation/conflict, typed destructive failure, honest provider uncertainty and persistence |
| Installation / operations / public source | Node installation verified; consult per-commit container CI | Generic frozen install/build, separate worker, restart/media and independent backup restoration verified. The separate container workflow checks the documented Compose startup, source offer, non-root writes and media restart persistence on a container-capable runner. Its current outcome is the actual Actions result, not an assumption based on these files. |

This does **not** meet a claim of universal 9/10, exhaustive WCAG conformance, live integration success, or production readiness.

## Material defects found and corrected

- Private-roster enumeration through a task owned by a different organizer.
- Media loss after uploader deletion, public exposure of private/history assets, and loss of images needed for revision restoration.
- Ordinary edits changing moderation flags or comment ancestry.
- Duplicate manual recovery and task/event confirmation/cancellation/release races.
- Mutable approved publishing content, followed by the real Bluesky adapter's missing-timestamp contract defect.
- Browser-local dates ignoring the selected timezone; invalid optional schedules that could otherwise become immediate publication.
- Public recognition preselected despite opt-in copy; legacy unsafe true values now require recorded renewed consent.
- Narrow finance overflow, small-brand/long-name layout issues and hidden staff navigation destinations.
- A moderate build-only selector-parser dependency advisory; latest parent remained pinned, so a compatible patched child override was applied.
- Container review found runtime pnpm store revalidation under a different non-root user; Compose migration/worker commands now use installed Node/tsx directly. The first check's invalid-primary-secret failure was a test-fixture error, corrected separately rather than weakening authentication.
- Container startup then passed but its source offer returned 503: the example's empty source-archive setting shadowed the image default. Compose now applies an explicit empty-value fallback. The same unchanged source-download check must pass; the final CI result records the retest.

## Genuine external and unverified gates

Operators must configure a one-time setup secret, register/sign in, verify an authenticator and complete `/setup`; no default owner or public test bypass exists. Provider accounts/credentials/approvals, supported API versions, tax/legal wording, storage permissions and production token renewal belong to each operator. The actual OS Web Share sheet was unavailable in headless Chromium; handler payloads were tested with explicit browser bridges, and graphics/downloads separately. A full manual assistive-technology/zoom review and actual operator production-host deployment remain unverified. Linux container execution is evidenced by the corresponding commit's actual container CI, not inferred from a Dockerfile.

No outside messages, posts, purchases, real charges, DNS changes or production website publication were made during application verification. Source repository publication is separate from website publication. A local source tree/archive is **not** proof of a published repository: verify the actual public remote and commit with the source host. The owner handoff records that separate publication outcome.

The detailed installation-private review records, raw check results and screenshots are deliberately excluded from the public source. SCREEN-INVENTORY.md describes screens/actions/shared states and their scope without disclosing organization data.
