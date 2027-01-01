# Android scrolling screenshot investigation for root review

## Decision

Keep the current layout pending device evidence. ADR 0118 already moves ordinary mobile routes onto the document. No common clipping rule surfaced on the long mobile pages. Removing sticky navigation or widening that change to every workspace would affect Settings navigation, camera sizing and history without evidence that it enables Android capture.

[Android Help](https://support.google.com/android/answer/9075928) describes Capture more on Android 12+ on most scrollable screens. Android selects a [scroll capture callback](https://developer.android.com/reference/android/view/ScrollCaptureCallback) for scrolling content in the host app. [Chrome Device Mode](https://developer.chrome.com/docs/devtools/device-mode) can capture content beyond the viewport. A full-height PNG measures document extent only. It cannot establish Android target selection, stitching quality, OEM support or whether the action appears.

## Local evidence

Headless Chromium (Playwright build 1187), 800 CSS px high, DPR 1, light and dark, mobile layout at 320 and 390, desktop at 1280. Intercept requests before navigation, abort off-origin requests, return 401 for signed-out identity, then use a fictional owner, empty inventory and synthetic package metadata. Optional APIs returned unavailable for Settings. An initial generic success payload failed Settings rendering and was discarded. Compare document scrollHeight, main clientHeight/scrollHeight and in-memory fullPage PNG height after rendering. No image retained. Values below are CSS pixels for these fixtures only.

| Surface                        |  320 |  390 | 1280 |
| ------------------------------ | ---: | ---: | ---: |
| Public landing                 | 3105 | 3087 | 4462 |
| Public Downloads               |  909 |  835 |  845 |
| Trust                          | 2366 | 2053 | 2035 |
| Settings                       | 4928 | 4464 |  800 |
| Activity with unavailable data |  955 |  918 |  800 |

Mobile full-page heights matched document heights. At 390, signed-in Downloads, empty Home, Cameras and Wall fit 800. A short page has no extra distance to capture. Desktop Settings had 3503 px inside an 800 px main. Full-page capture omitted that nested extent as expected.

Landing and editorial routes (including Contact and account deletion) use the document with sticky navigation. Downloads had no sticky header in the public sample. PublicHeader locks body while its mobile menu is open and clears it on cleanup. Closed pages measured visible body overflow. The app top bar and Settings jump row stick within the current host. Sidebar manages mobile focus and inert state. Native dialogs contain scrolling and ModalDialog preserves the host offset and focus. Avoid global overflow overrides.

App.tsx applies app-shell-document through 768px except Wall and active browser camera. Live viewer exits the ordinary shell. Keep those bounded surfaces intact. history-nav.ts resolves visible main overflow to document.scrollingElement, otherwise main. It saves rounded nonnegative offsets with history metadata and retries restoration during delayed layout for up to two seconds, stopping on user input. Settings section jumps yield to saved offsets. Existing history tests exercise metadata, invalid offsets and navigation with a synthetic main, so browser host selection needs separate acceptance.

## Restoration finding

Set the active host to 420 px, invoke the Activity sidebar button programmatically, then use browser Back. At 600 ms mobile offsets varied from 8 to 52 px in both themes. A separate light run with startup settled and a 2400 ms return wait reached 420 on mobile. Desktop returned to 473 in both themes from a requested 420 and repeated that result after settling. Treat this as an offset discrepancy to investigate. Programmatic invocation bypasses drawer interaction. Trace history.state.beaconScroll at push and pop, layout shifts and the first visible section before attributing the shift to restoration. Repeat with real pointer navigation and successful fixtures before changing history behavior.

## Acceptance before changing the shell

- With approval for a clean Android lab device, record OS, OEM, browser version, tab versus installed mode, CSS viewport and zoom. Use synthetic local content with camera and microphone disabled. Compare a known long control, landing, Downloads, Trust, Settings and populated synthetic Activity from top and mid-scroll. Record whether Capture more appears and whether first and last markers survive without repeated sticky bars, gaps or clipping. Record outcomes only. Compare short content and desktop-site mode separately.
- At 320, 390 and 1280 in both themes, verify Back and Forward across Activity/Clips and Settings, anchor jumps, delayed content and manual interruption. Check drawer Escape and focus return, checksum and Activity dialog focus containment, exact offset after dismissal, and background lock cleanup. Verify bounded Wall, viewer and camera mode with inert placeholders. Reject changes that obscure indicators or alter privacy controls.
- If only a nested route fails, isolate its height or overflow rule locally and repeat against baseline. If document routes fail alongside the control, investigate browser and device eligibility before changing CSS. A shell migration requires separate approval.
- For sharing, prefer a deliberate Copy public link or user-invoked system chooser with a visible preview and cancel path. Allowlist canonical public destinations and strip queries and fragments. Keep authenticated views, invitations, identifiers, diagnostics and media out of shared content. Require separate approval for any new sharing UI. No screenshot detection, automatic capture or automatic sharing.
