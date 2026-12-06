# Chrome Web Store submission preparation

Status: development preview, **not submitted or approved**. Do not present synthetic tests as live TikTok validation or publish automatic placement claims. Complete the real-account and policy gates in RELEASE-GATES.md first.

## Proposed listing

Name: TikTok Saved Organizer Local

Short description: Organize TikTok favorites with private, on-device analysis.

Description: Collect your favorites from your own signed-in TikTok browser tab, analyze captions, images and speech locally, and review suggested existing collections. The extension supports video and photo posts, review-only suggestions, private exports, and independent collection membership verification. It does not automatically change favorites or collections. Public model weights may be downloaded on demand; inference stays on your device. No separate subscription, AI account or telemetry. Independent open-source project, not affiliated with TikTok.

Category: Productivity (confirm against current dashboard options).

Support: https://github.com/AhashR/tiktok-saved-organizer-local/issues

Privacy policy: publish the reviewed PRIVACY.md at a public URL controlled by the developer. Suggested URL if repository visibility permits: https://github.com/AhashR/tiktok-saved-organizer-local/blob/main/PRIVACY.md

## Permission rationale for review

| Permission | Purpose |
|---|---|
| storage, unlimitedStorage | Account-scoped preferences and on-device evidence, embeddings, checkpoints and journals. |
| tabs, scripting | Identify and communicate with the explicitly selected TikTok tab, recover the bundled content script when needed. |
| activeTab | User-initiated visible-frame capture of an exact TikTok post. |
| alarms | Opt-in daily or weekly Favorites synchronization, only with the active own Favorites page available. |
| www.tiktok.com host access | Read the user's own Favorites and collection inventory, and exact post evidence. |
| Optional TikTok media hosts | Retrieve media needed for local OCR, vision, speech and preview after permission is granted. Includes the two exact native playback hosts observed in authenticated post details, not a broad TikTok subdomain wildcard. |
| Optional model repository/CDN hosts | Retrieve pinned public model weights for local inference. |

Data disclosure: account identifier, favorite links, locally processed post content, local labels and activity journals are handled on-device. Review all current Web Store data categories against actual code; do not select a claim that no user data is handled merely because data remains local. Public model downloads and source reads make network requests, not external inference calls. Never upload real-account screenshots or exported personal data as listing assets.

## Submission checklist

- Register the intended Google developer account, enable two-step verification and complete any required registration fee and identity verification. The account owner must authorize payment and legal declarations.
- Confirm applicable TikTok terms and Chrome Web Store policies; independently test real-account functionality, privacy, permissions, model license and packaged executable resources. Downloaded weights must be treated as data, not remote executable code; verify the bundled third-party runtimes against the current remote-code rules.
- Build with `npm ci`, `npm test`, `npm run build`, `npm run test:browser`, `npm run test:scale`, `npm run installer`. The installer ZIP is rooted at manifest.json. The build generates 16, 32, 48 and 128-pixel PNG icons.
- Prepare genuine screenshots of the built extension with **synthetic fixture data only**, not the user's private account. Verify the current store's asset dimensions and required fields in its developer dashboard.
- Upload the verified extension ZIP (not the Windows EXE) in the official developer dashboard. Complete data-use disclosures, permission justifications, visibility and pricing settings; submit for review only after the release gates pass. Chrome Web Store approval and ordinary user installation remain separate from GitHub prereleases.

Official references:
- https://developer.chrome.com/docs/webstore/register/
- https://developer.chrome.com/docs/webstore/prepare/
- https://developer.chrome.com/docs/webstore/program-policies/policies
- https://developer.chrome.com/docs/extensions/how-to/distribute

## Browser-closed processing boundary

The extension cannot execute JavaScript while the entire browser process is stopped. Keep the separately opened processing window and TikTok tab running if you close the main dashboard. Full browser-closed offline inference requires an optional installed native worker with a durable input queue of previously obtained evidence. It must not read Chrome credentials, extract cookies, bypass extension permissions or access TikTok without the browser session. Keep the existing extension-only preview until that optional architecture is designed, implemented and independently validated. Importing new Favorites still requires the live authenticated browser.
