# Screen and interaction inventory

The independent-review regression pass adds version-fingerprinted keyboard filter, canonical discussion/Back, unsent draft, support readiness/authentication, event/DST/caption and 320px editorial lifecycle evidence. Publishing, Community, Organizing, People, Money, Advertising, Social and Settings queues were retested at 320, 390, 768, 1024 and 1440 pixels. See REVIEW-REGRESSIONS.md for actual states, reproduction steps, fixture boundaries and the unchanged manual-accessibility/provider gates.

This is the runnable product, not a component gallery. Every staff action below is also checked on the server. The list describes implemented controls, not proof that every role × viewport × error-state combination was tested. See VERIFICATION.md for evidence and explicit limits.

## Public and shared journeys

### Connected-journey additions

| Surface | Real actions and stored state | Important recovery and privacy states |
|---|---|---|
| Issues `/issues`, `/issues/:id` | Dated explanation, sources, questions, related reporting/opportunities, one canonical discussion, updates, outcomes and follow/unfollow | Empty sections omitted; private children require current authorized staff scope and session proof; canonical retarget conflicts with an actual simultaneous comment rather than orphaning it |
| Member home `/account` | Saved reading, explicitly followed items, unread/read activity, private server drafts, cadence preferences, commitments | Optimistic draft generations survive stale saves/discards and recreation; destination and guest text survive authentication; muted/blocked/unpublished/read notifications are suppressed before dispatch |
| Publishing and organizing administration | Issue/article relationships, scoped events/tasks, evidence-supported outcomes and consent-aware follow-up preparation | Save/reload/edit/publication/revisions; no invented outcome or implied follow-up delivery |
| Social/newsletter administration | Explicit destinations, text/image capability disclosure, validated cropped copies and Undo, review/approval, cancellation, queue/recovery | Unsupported images rejected rather than dropped; editor newsletter access is separate from owner/admin social/provider access; positive transport evidence cannot become an automatic duplicate retry |
| Settings and installation health | Six independent module switches, provider evidence states, backup/restore observations, queued/failed work, safe recovery | Disabling a module preserves records and existing member commitments; a saved toggle is not verified delivery or an observed successful backup |

The checklist below remains the wider product inventory. This addition does not claim an exhaustive role × state × device accessibility audit.

| Screen / route | Primary interactions | Access and persistence |
|---|---|---|
| Home `/` | Lead and supporting coverage, discussions, initiatives/events, newsletter opt-in, navigation | Public; database content, explicitly labeled removable demonstrations |
| News `/news` | Search, tag/category filters, pagination, editorial/member distinctions | Public published content only |
| Article `/news/:id` | Long-form reading, byline, sources, corrections, shared discussion, sharing, copy caption/link, graphic download, save/follow/mute/report | Public published article; authorized author/editor draft access; one discussion root shared with Community |
| Community `/community` | Category and latest/unanswered/active views, search/pagination, new topic | Public reading; signed-in validated posting |
| Conversation `/community/:id` | Replies and limited nesting, own edits, helpful reactions, bookmarks/follows/mutes, blocking/reporting; authorized moderation controls | Same persistent article/topic conversation, no duplicate comment store |
| Initiatives `/initiatives`, `/initiatives/:id` | Objective/status, organizers, related coverage/discussion, resources, events and volunteer tasks | Public discovery; scoped organizer management |
| Events `/events`, `/events/:id` | Timezone, accessibility and location visibility, RSVP/contact consent, cancellation/waitlist, calendar download | Capacity and commitments transactional; RSVP never claimed as attendance; private roster not public |
| Search `/search` | Text/type search and result navigation | Published/readable records; no private roster, finance, login-identity search |
| Profiles `/people/:id` | Pseudonymous public display, opted-in avatar/locality/history/achievements | Private login identity and email excluded |
| Support `/support` | Configurable payee/wording, amount/frequency, hosted test-mode Checkout, recurring-support management | Setup explanation if unavailable; no success inferred from return URL |
| Guidelines `/guidelines`, privacy `/privacy` | Installation policy/contact, safety/retention explanation | Runtime policy settings; no implied tax status |
| Newsletter `/newsletter/confirm`, `/unsubscribe` | Deliberate confirmation/unsubscribe with recoverable invalid-token state | Consent history; GET alone does not subscribe |
| Not found | Route recovery/navigation | No invented successful record |

RSS, sitemap, crawler-visible article metadata, canonical URLs, per-article share images, licensed corresponding-source and license endpoints are server surfaces, not administrative shortcuts.

## Accounts and member workspace

| Screen | Primary interactions |
|---|---|
| Register `/account/register` | Display name, private email/password, abuse controls, safe intended destination and comment-draft recovery; first registrant is a member |
| Login `/account/login` | Local sign-in; only configured Google/Apple/Microsoft options; intended destination; clear failures |
| Recovery/reset `/account/recover`, `/account/reset` | Real configurable mail workflow, token/password validation, recovery; unavailable mail is not called sent |
| MFA `/account/two-factor` | Authenticator/recovery verification; session-bound proof |
| Dashboard `/account` | Commitments/cancellation/release, saved and followed items, notification inbox/read state, preferences, own contribution drafts/submission/editing, safety list, appeals, ownership offers |
| Profile `/account/profile` | Display name, biography, avatar upload, locality, contribution/achievement visibility |
| Security `/account/security` | Verification request, authenticator enrollment/confirmation, recovery codes, active-session revocation, explicit provider linking/unlink safeguards, own account export, destructive deletion |

Members cannot publish editorial articles, grant roles, read other users' exports, or access private staff data. Enrollment does not substitute for a session having passed MFA.

## Staff and installation surfaces

`/admin` is a role-scoped operational overview. `/admin/:area` renders queues and details; there is no public authenticated demo mode.

| Area | Roles and actual actions |
|---|---|
| Publishing `/admin/publishing` | Editor/administrator/owner: search/status queues; create and edit articles; contributor submissions/review; preview, sources/tags/bylines/alt text; draft/review/schedule/publish/unpublish/correction; revisions and optimistic-conflict recovery. Past scheduled revisions restore as drafts; revision recovery does not erase moderation locks/pins. |
| Community `/admin/community` | Moderator/administrator/owner: topic/comment queues, report context/prior decisions, reasoned hide/restore/lock/pin, report resolution/dismissal, appeal review/restoration; achievement rule management/recognition/revocation where authorized. Reports never trigger removal by count alone. |
| Organizing `/admin/organizing` | Scoped organizer/administrator/owner: initiative/event/task forms, edit/cancel, explicit timezone, accessibility/capacity, private consent-aware roster, assignment, RSVP versus attendance, submitted-task confirmation. Owning a task does not grant access to an unrelated event roster. |
| People `/admin/people` | Moderator restrictions/timeouts/bans with reasons and appeals; administrator/owner people management as authorized; owner-only role/ownership transfer safeguards. Demotion applies to existing sessions. |
| Money `/admin/money` | Owner/administrator only: payment/subscription ledger and transaction filters, receipt/processor references, reconcile, typed refund/cancel confirmations, sponsor inquiries and truthful unconfigured/error states. Moderation role alone has no access. |
| Advertising `/admin/advertising` | Owner/administrator: safe image/alt/destination, placement/context, dates, approval, aggregate impression/click reporting. Sponsor inquiries are handled in Money. No executable creative or private-profile targeting. |
| Social `/admin/social` | Owner/administrator: per-platform draft preview, edit/approve/schedule/queue; setup/authorization/failed/uncertain/provider-confirmed states and retries; frozen approved payloads. Newsletter issue draft/edit/review/approval/delivery queue/cancel and audience consent state. |
| Settings `/admin/settings` | Owner/administrator within authorization: organization/branding uploads/colors/contact/policies/timezone/domain/payee, provider requirements/status; owner-only consequential installation actions and guarded demo removal. Credentials are configured in protected runtime settings, not displayed. |
| System `/admin/system` | Owner/administrator: durable job search/status/details, safe retry/cancel/manual uncertainty review, audit/operational evidence and installation export/backup guidance. Unknown job types are not given an unsupported retry. |
| Installation `/setup` | Local account + verified MFA + explicit one-time operator secret; organization/settings activation. Missing secret disables activation; no first-user ownership/default password/bypass. |

## Shared controls and applicable states

Navigation includes keyboard skip link, mobile menu/expanded state, account controls and authorized administration entry. Shared controls include semantic labeled fields, media validation/upload/alt text, safe Markdown preview, search/filter/pager, contextual record pickers, status chips, save-progress/error feedback, retryable fetch errors, empty states, typed/reasoned confirmation dialogs, and conflict/revision recovery.

Applicable states are signed out, signed in, insufficient permission, expired session, empty/populated, loading/saving, validation failure, server failure, success, cancellation, destructive confirmation and recovery. They are implemented through shared components and server responses, but have not been exhaustively operated on every screen. Direct negative authorization and state-transition tests are not interchangeable with browser or assistive-technology evidence. External provider authorization/delivery remains separately blocked until the operator supplies approved credentials.
