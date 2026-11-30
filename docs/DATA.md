# Data ownership, privacy and export

Each operator owns its installation and database. There is no national participant registry. Public profile names may be pseudonyms; login email and identity-provider details are not public profile fields. Locality, contribution history and achievements have explicit public visibility controls.

Achievement visibility defaults to private. A genuine earned award is not public consent. Publishing recognition requires an explicit authenticated opt-in, server-recorded consent timestamp and consent-history entry; opt-out hides it again. Legacy `publicAchievements=true` values without recorded visibility consent are treated as private and require renewed opt-in. The profile form must not preselect this permission when the preference is absent.

Event RSVP is not organizer-confirmed attendance. Participant lists are private to authorized scoped organizers; contact details require consent. Moderators do not inherit organizer rosters, payment history or integration secrets. No voter files, political inferences, persuasion scores, sensitive-attribute ad targeting or donor rewards are implemented.

Members can export their own account through Account security, including profile, preferences, authored contributions, commitments, consent history, achievements and payment-status records. No export should include another member's private fields.

Account deletion removes login identity and active sessions and anonymizes published bylines. Published contributions may remain for discussion integrity; financial status records and moderation/security audit evidence may be retained where necessary. Operators must adapt retention and legal policy to their jurisdiction, disclose it, and implement appropriate deletion handling in backups and third-party providers. Current retention limitations must not be concealed.

Media attached to retained publications, organization branding, or revision history is retained without its deleted uploader's identity. Current readable references determine public access; an image removed from current content is not made public merely because an older revision used it. Historical images remain available only to the appropriate authenticated author/staff so revision recovery still works. Unreferenced deleted-account uploads are removed logically and by the durable storage-deletion worker; failed physical cleanup is visible in Jobs and can be retried after storage repair. Backup retention and eventual purging of retained shared content/history are operator responsibilities, not an automatic legal-compliance promise.

An installation export/backup requires the database plus separately persisted media and recoverable secrets. Never upload a live dump, private configuration, user records or branding to the public software repository. Aggregate advertising metrics do not contain member identifiers.
