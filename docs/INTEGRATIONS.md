# Integration setup and operating costs

Support requires the owner to configure its public legal payee and neutral support wording in Settings (or `SUPPORT_PAYEE` / `SUPPORT_WORDING` as defaults). An unset payee disables checkout. No tax-deductibility status is implied.

All optional adapters are replaceable. None is required to read, publish, discuss, or organize locally. A configured credential is not proof of provider approval or a successful test. External delivery defaults off.

| Capability | Setup | Potential costs and limitations |
|---|---|---|
| Core hosting | Node.js, PostgreSQL, persistent media, HTTPS and worker | Server, database, storage, domain, backups, bandwidth and maintenance costs |
| Email | `SMTP_URL`, `MAIL_FROM`; review sender authentication; explicit delivery permission | SMTP provider fees, sending limits, reputation, bounce handling |
| Media | Persistent `MEDIA_DIR`, or S3 bucket/endpoint/region and standard AWS credentials | Storage, request and transfer charges; validate permissions and lifecycle |
| Stripe support | Test secret and webhook signing secret; endpoint `/api/stripe/webhook` | Processor fees, supported countries, legal payee requirements; no tax-deductibility assumption |
| Google identity | Google OAuth web client; callback `/api/auth/callback/google` | Consent-screen verification/limits may apply |
| Apple identity | Services ID, signing credentials expressed as renewable client-secret JWT, optional app bundle ID; callback `/api/auth/callback/apple` | Apple developer membership may charge; client-secret JWT expires and must be renewed before expiry |
| Microsoft identity | Entra app registration, tenant choice, web redirect `/api/auth/callback/microsoft`, client ID and secret | Tenant consent policies and secret expiry apply |
| Bluesky | PDS origin, DID and authorized access token | Session-token expiry/refresh; use the account's own PDS, not a public read-only AppView |
| Mastodon | Instance HTTPS URL and OAuth token with `write:statuses` | Instance policy and rate limits; idempotency keys used |
| Facebook Pages | Authorized Page ID, Page token, relevant Page permissions, app review as needed | Page publishing only; no personal-profile auto-posting |
| Instagram | Professional account ID, authorized token, publishing permissions, publicly reachable HTTPS image | Professional accounts only, account/page authorization and app review may apply |
| LinkedIn | Authorized person/organization URN, OAuth token, versioned Posts API access | Permission/product approval, organization roles, API version sunsets |
| X | User-context authorized bearer access with posting permissions and supported API entitlement | API charges, plan limits and policy restrictions can apply |

## Authentication

Better Auth core uses the local PostgreSQL database and no hosted Better Auth account. Stable provider identifiers are `google`, `apple`, and `microsoft`. Only configured providers appear on sign-in. Implicit email-based account linking is disabled, even for verified provider emails. A signed-in user explicitly links a configured provider in Security and must complete that provider's ownership flow. Staff also need session-bound MFA. Different-email linking and removing the last login method are disabled. Do not manually merge accounts because email strings match.

Register exact HTTPS callback origins with each provider; use the actual deployment origin. Email verification and recovery require a configured mail sender. Without mail, local email/password accounts can participate with an explicit unverified identity state; production operators should configure verification before opening enrollment. Privileged operations require verified TOTP enrollment. Keep recovery codes private.

OAuth and TOTP interaction, advanced linking, social-token refresh and provider approvals must be independently verified before enabling them in production; see the gauntlet report rather than assuming SDK configuration proves these behaviors.

## Payments

Use test-mode Checkout during setup. `APPROVE_LIVE_PAYMENTS` remains false until the owner separately approves a live account. Trust signed processor webhooks, never a success redirect. Duplicate event IDs do not create duplicate credit. Store no card data. Processor portal configuration is needed for recurring cancellation and receipts. Configure legal payee/contribution wording appropriately; neutral support wording makes no tax claim.

## Delivery safety

`ALLOW_EXTERNAL_DELIVERY=false` prevents publishing and real SMTP sends. Missing credentials produce `needs_setup`. An approved social draft is not a queued or published post. A queued message is not a sent message. A provider-confirmed identifier is required for success; ambiguous network outcomes require review before retrying.

Meta publishing additionally requires `META_API_VERSION`; LinkedIn requires `LINKEDIN_API_VERSION`. There is deliberately no guessed “current” version. Select a supported version from the provider's official documentation and monitor its sunset schedule. The synthetic versions used by HTTP contract tests are not supported-version recommendations.

The publisher adapters support text posts; Instagram additionally uses the configured HTTPS image. A provider preview is not proof of media acceptance, delivery, permissions, or approval. Access/session tokens have provider-specific expiry; automatic token renewal is not implemented by these publishing adapters. Operators must renew credentials securely when required. A 401/403 response puts a post in `authorization_required`, not published. Missing endpoint/account/version configuration leaves it in `needs_setup`. Configure credentials, then explicitly retry the unchanged approved attempt; editing requires approval again.

Queueing freezes an approved content/media snapshot, expected revision and intended publication timestamp. Those bytes and timestamp are preserved across retries. Queued, publishing, uncertain and published records are not editable. Never manually alter a queued row to replace its payload. Legacy queued jobs missing the approved snapshot, revision or timestamp are quarantined as `needs_review` before any provider call: inspect the provider account, cancel the old attempt, and create/approve a new draft. Do not blindly retry an uncertain outcome.

## Official references consulted

- https://www.better-auth.com/docs/installation
- https://www.better-auth.com/docs/adapters/postgresql
- https://www.better-auth.com/docs/plugins/2fa
- https://docs.stripe.com/webhooks
- https://docs.bsky.app/docs/api/com-atproto-repo-create-record
- https://docs.joinmastodon.org/methods/statuses/
- https://developers.facebook.com/docs/pages-api/posts/
- https://developers.facebook.com/docs/instagram-platform/content-publishing/
- https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
- https://docs.x.com/x-api/posts/create-post (automated documentation access was blocked; live validation remains required)

## Composer capability boundaries

The composer selects one server-configured destination per platform and binds approved work to that configuration. Changing credentials/account configuration after approval stops the queued attempt rather than publishing to a different destination. Scheduling is performed by this installation's durable queue. Configuration alone is not verified delivery.

Current adapters publish text to Bluesky, Mastodon, Facebook Pages, LinkedIn and X; they reject attached images rather than silently discard them. Instagram publishes an image with a caption. Its adapter does not transmit native alt text: the entered image description is appended visibly to the caption and included in the preview/limit. The editor can create an accurately previewed cropped copy through the normal validated-media upload pipeline; it never overwrites the original. Provider-side formats/limits, permissions, review and fees remain applicable. Multiple same-platform accounts, video, carousels and personal Facebook-profile auto-posting are not supported.

Operational provider evidence records actual acceptance/failure against a configuration fingerprint. Injected provider fixtures and loopback SMTP do not establish live verification. A positive response followed by a local database failure is quarantined with its returned identifier; an owner can finalize the stored result locally without sending again. Unknown outcomes require provider reconciliation before a retry.
