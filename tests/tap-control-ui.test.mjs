// Compatibility command: the independent local component was retired in 0.9.9.
// The unified assistant runner uses the real built app, original tap APIs and a
// disposable synthetic database. It checks four tap operations, permissions,
// physical confirmation, cancellation, draft recovery and original receipts.
// Build first, then supply MONGODB_URI (explicit isolated loopback replica set)
// and EXPECTED_BUILD_ID. PLAYWRIGHT_MODULE, CHROMIUM_PATH and
// V099_ASSISTANT_UI_EVIDENCE_DIR can override local test dependencies/evidence.
// Provider services remain disabled; actual ASR/image/provider acceptance is
// recorded separately and is not claimed by this compatibility command.
await import('./v099-assistant-ui.test.mjs');
