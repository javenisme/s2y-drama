# Hosted OpenSkydive voice adaptation

Upstream: nexu-io/opendesign-tv, main d4b860b (2026-12-20), Apache-2.0.
VoiceDock.tsx, orbPlacement.ts and voice-companion.css retain the original orb markup,
obstacle avoidance, drag behavior and liquid-glass styles. Hosted adaptations use
session-only position storage, account-remounted lifecycle and application store scope
instead of a desktop profile or an outer Router context.

Browser recognition is the upstream browser STT option. It is explicitly started,
never listens on launch, and may use the browser vendor's online recognition service.
No local ASR process, arbitrary endpoint, desktop capture or OS automation is enabled.
Optional reply reading uses browser speech synthesis and stops before listening,
when collapsed, on project change and when the page is hidden.

Drive applies validated canvas edits after the user asks to understand the command;
Guide returns advice without edits; Dry-run shows the proposed edits before Apply.
Supported actions: add text/image/video/audio node, update an existing node prompt.
No model IDs, provider settings, URLs, deletion, media execution or OS actions are
accepted in model output. New nodes use the existing canvas defaults.

Listening is free from Drama Credits. The explicitly labeled Understand action uses
the account's selected Dispike text model and the existing revision-bound one-use
quote mechanism. It never retries automatically. It does not generate media.
Project/account changes and local or remote canvas changes invalidate old plans.
The director draft shortcut only fills a text field; normal generation stays separate.

Full upstream desktop screen driving, vision pointing, cross-app hotkeys, local
speech services and unrestricted canvas tools are outside this hosted subset.
Mock-browser tests do not establish real microphone or vendor STT quality.
