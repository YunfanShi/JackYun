# LAN trust, reconnection and encrypted transport

The LAN gateway remains on port 45820 by default. Android remembers a paired
session, not the six-digit PIN. Bonjour/hotspot addresses are only candidates,
never trusted merely because they announce JackYun. For a changed address,
Android asks the candidate to HMAC a fresh nonce with the paired session secret
before sending its existing session cookie. The authenticated offline pack
also checks the Mac database ID before sending queued records. A changed or
revoked session requires a new pairing. The Mac LAN settings show paired devices
with per-device revocation, and revoking a session closes its LAN event stream.

## TLS configuration

Default HTTP is not encrypted. Its proof-of-possession helps prevent connecting
to the wrong Mac, but does not protect against a man-in-the-middle relaying
messages or reading the HTTP cookie/data. Use HTTP only on networks you trust.

To run the LAN gateway as HTTPS, configure the Mac runtime environment:

- `JACKYUN_LAN_TLS_CERT`: absolute path to PEM certificate chain.
- `JACKYUN_LAN_TLS_KEY`: absolute path to its PEM private key.
- `JACKYUN_LAN_TLS_HOST`: hostname in the certificate SAN (e.g. a locally
  resolvable Mac hostname), including the hostname Android will connect to.

Restart the gateway after configuring these. It uses TLS 1.2 or newer and
advertises HTTPS and the configured certificate hostname via Bonjour. The
device/browser must trust the certificate chain and validate that hostname;
Android keeps normal platform trust checks and will never bypass certificate
errors. The app currently supports private IPv4 LAN addresses and .local host
names for Mac pairing. Certificate trust and DNS resolution must be configured
separately; the app does not provision a local CA or automatically install
certificates. For a private CA, issue a certificate whose SAN contains the
chosen .local hostname, then have the phone owner install the CA certificate
in Android Settings > Security & privacy > More security settings > Install
a certificate > CA certificate (menu names differ by handset). The app accepts
user-installed CA roots only for .local names; all cloud domains and other
hosts retain system-only trust. This is an explicit trust decision: install only
a CA you control/trust, never accept an unverified certificate warning. The
Mac hostname must resolve on the phone. Do not expose the LAN listener directly
to the internet.

When TLS configuration is incomplete/invalid, gateway start fails rather than
falling back to HTTP. Transport changes invalidate previous protocol sessions.
An HTTPS pairing is never migrated automatically to HTTP.

## Workspace routing

The optional launch preference checks local cached workspace first, then a
verified paired Mac, then the official portal if the network is validated.
Selecting this mode never interrupts an open card/editor/chat on a network
change; cached offline data stays available and sync is retried in place.

## Offline cache isolation

The native app uses a restricted WebView lifetime for the offline workbench.
Only the exact bundled offline HTML, script and stylesheet are served there;
missing files cannot fall through to network requests. Other navigation,
iframes, external resources and file/content access are denied. Switching to
an online page destroys the offline instance. Online bridge methods cannot
read or modify the local pack, outbox or conflict history.
