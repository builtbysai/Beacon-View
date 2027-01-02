# 0140 - Contextual spotlight onboarding

The first-run walkthrough highlights existing visible navigation and setup controls
without replacing Home. Opening or advancing the guide does not initiate capture,
request permissions, connect storage, or mutate account settings. On small screens
it previews the actual navigation drawer while the modal keeps background actions
inert. Skip, Finish, Back, Next and Escape provide control; Settings offers replay.

Automatic launch is limited to an ordinary first authenticated empty Home with no
pending intent, device setup or active work. The account-scoped version marker and
previous home-guide marker suppress repeat introductions on the same browser.
An existing empty account with no local marker can see the introduction once.
A scope or route change dismisses the current walkthrough. The browser-only marker
is not an account entitlement or authorization mechanism.

The focused browser script uses only intercepted synthetic accounts and no real
camera, microphone, location, notifications or provider requests. It checks mobile
and desktop layouts, light and dark themes, first-run, completion, dismiss and
replay; physical Android WebView and real account switching remain unqualified.
