# Security and safe operation

Report vulnerabilities privately through GitHub if available. Do not attach account exports, cookies, signed media URLs or private browser logs to a public issue.

The public preview is read-only with respect to TikTok. Independent membership verification is provided after a manual native user action. No automatic native write adapter is shipped.

The extension action's **Capture visible frame** command uses the temporary activeTab grant from the user's click. It captures only the active TikTok tab and stores the screenshot locally. It does not navigate the page, change favorites or issue a TikTok write request.

The future single-addition contract must remain gated on:
- Exact own-account identity, valid numeric string video and collection IDs.
- Complete, recent, independently matched collection inventory.
- Authentic source and confirmed favorite status.
- Explicit authorization and a validated model with calibrated confidence at least 0.90 for automatic classification.
- Persistent journal reservation before the first and only write.
- No concurrent writer, no favorite toggles, no automatic new collection, no multi-ID requests.
- Exact independent readback including every original collection member. A missing or ambiguous readback stays uncertain and blocks subsequent writes. No automatic retry.

All user content is untrusted data. The UI renders it as text; it does not execute content or imported scripts. The build bundles JavaScript and WASM, uses a strict extension CSP, pins dependency versions and excludes private files. Browser-extension permissions and model dependencies require recurring review.

