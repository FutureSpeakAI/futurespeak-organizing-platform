# Security reporting

Do not post credentials, member records or exploit details exposing users in a public issue. Use the repository's private vulnerability reporting feature when enabled; otherwise contact the operator through the site's configured security/contact channel to arrange private disclosure. A public repository URL and dedicated reporting contact must be configured by the maintainer before public release.

Include affected version, reproduction, expected/observed behavior and minimized redacted evidence. Do not test against third-party installations without authorization. No security certification is claimed. Restrict deployment until critical and major findings are resolved and retested.

Keep Node.js, PostgreSQL, Better Auth and dependencies maintained. Use HTTPS, strong unique secrets, TOTP for privileged accounts, scoped integration permissions, verified backups, a least-privilege database account and credential rotation. Test role demotion and privacy boundaries server-side, not only navigation.
