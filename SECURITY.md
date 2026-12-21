# Security Policy

## Supported Versions

Security fixes are applied to the latest release on the `main` branch.

## Deployment Security Recommendations

- **Local Desktop Usage**: UpNext binds to `127.0.0.1` by default and validates `Origin`/`Referer` headers on mutating requests.
- **Headless / Remote Server (`UpNext-server`)**:
  - Set `UPNEXT_API_TOKEN` to a strong random secret whenever binding to a LAN, Tailscale, or public interface. Non-loopback requests to `/api/*` and `/images/*` will require `Authorization: Bearer <token>`.
  - Terminate TLS in front of UpNext using **Tailscale**, **Caddy**, or **Nginx**, and set `UPNEXT_TRUST_PROXY=1` only when behind a trusted reverse proxy.
  - Keep `UPNEXT_PUBLIC_DEMO=1` enabled for any untrusted public showcase instance.
- **Android APK**: `android:allowBackup="false"` is enabled so API keys and hidden Vault databases are excluded from automatic cloud backups.

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities. Report them privately via GitHub Security Advisories on the [TenKdoToLami/UpNext](https://github.com/TenKdoToLami/UpNext/security) repository, including reproduction steps and affected version.
