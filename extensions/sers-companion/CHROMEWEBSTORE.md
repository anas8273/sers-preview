# Chrome Web Store Listing — جسر سيرس المرافق — SERS Companion

> Last Updated: 2026-12-29

## Store Listing

**Extension Name** [REQUIRED]
جسر سيرس المرافق — SERS Companion

**Short Description** [REQUIRED]
التقاط الشواهد مع طمس الهويات محلياً، مزامنة المؤشرات وجسر حضوري وفارس، والتعبئة المساعدة الآمنة لمنصة سيرس.

**Detailed Description** [REQUIRED]
Captures redacted school evidence screenshots, syncs aggregate education metrics, reconciles staff attendance with approved permissions, and assists teachers with human-confirmed form filling between Saudi Ministry of Education portals (Noor, Madrasati, Hadori, Faris) and the SERS school management platform.

FEATURES
• Redacted Evidence Capture — Capture reports from Noor, Madrasati, Hadori, or Faris, automatically hide student National IDs, mobile numbers, emails, and names on your own device, draw extra manual privacy masks if needed, and send only the masked image to your SERS evidence library.
• Aggregate Metric Sync — Read high-level school performance counts and percentages without copying any individual student names or ID numbers.
• Hadori and Faris Waiting Bridge — Match daily staff attendance with approved leave and permission records directly on your device, calculate net lateness and suggested substitute classes, and send only anonymous staff codes (such as STF-001) to SERS.
• Human-Confirmed Assisted Pre-Fill — Match prepared grades strictly by student ID, skip empty cells without entering zero, check maximum column scores, and highlight filled fields in soft green so you can review them yourself. The extension never clicks Save, Submit, or Approve on your behalf.
• Instant Fallback Protection — If an official portal layout changes, the extension pauses automatically and guides you to the official Excel export import inside SERS.

HOW TO USE
1. Sign in to your SERS account, open /account/companion, and create a revocable 90-day pairing token.
2. Click the SERS Companion toolbar icon to open the side panel and paste your pairing token.
3. Open Noor, Madrasati, Hadori, or Faris in a browser tab using your own normal login session.
4. Choose the task you want in the side panel (Evidence Capture, KPI Sync, Hadori and Faris Bridge, or Assisted Pre-Fill) and confirm every action manually.

PRIVACY
SERS Companion never asks for, reads, or stores passwords, one-time codes, Nafath credentials, or login cookies for any government portal. All student identity masking and staff ID matching happen locally on your computer before any data leaves your browser. Your pairing token is stored locally on your device only and can be revoked immediately from your SERS account.

PERMISSIONS
• Access to Noor, Madrasati, Hadori, and Faris — lets you capture reports, read aggregate counters, and pre-fill grade inputs only on those four official portals when you click a button in the side panel.
• Access to SERS (*.sers.sa) — lets you send your masked evidence screenshots, aggregate summaries, and anonymous attendance counts to your paired SERS workspace.
• Optional Downloads access — only requested if you choose to load local Hadori or Faris exported reports into the attendance bridge.

SUPPORT
Need help or have a privacy question? Contact privacy@sers.sa or visit https://app.sers.sa/legal/privacy.

Version 1.5.0 — Initial public release with Side Panel workflow, local visual privacy masking, Hadori and Faris attendance reconciliation, and human-confirmed assisted pre-fill.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Connects a Saudi educator's active Noor, Madrasati, Hadori, or Faris browser session to their SERS workspace for locally redacted evidence capture, aggregate metric sync, anonymized attendance reconciliation, and human-confirmed grade pre-fill.

**Primary Language** [REQUIRED]
Arabic (with English store documentation)

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Toolbar Icon 48×48 | 48×48 PNG | ✅ Ready | `icons/icon-48.png` |
| Toolbar Icon 16×16 | 16×16 PNG | ✅ Ready | `icons/icon-16.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-1-evidence-redaction.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-2-kpi-sync.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-3-hadori-faris.png` |
| Screenshot 4 | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-4-assisted-prefill.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | `store-assets/promo-small-440x280.png` |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | `store-assets/promo-marquee-1400x560.png` |

### Screenshot Notes
- Screenshot 1: Show the side panel open next to a sample portal report with student names and National IDs masked by dark privacy boxes before uploading to SERS.
- Screenshot 2: Show the Aggregate KPI Sync tab displaying school-level counts only (`AGGREGATES_ONLY`) with zero student names visible.
- Screenshot 3: Show the Hadori + Faris Waiting Bridge tab displaying anonymized `STF-001` staff codes and suggested substitute periods.
- Screenshot 4: Show the Assisted Pre-Fill tab with the permanent safety banner stating that Save is never clicked automatically, alongside soft-green highlighted score inputs awaiting manual teacher review.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `sidePanel` | permissions | Displays the SERS Companion workspace beside Noor, Madrasati, Hadori, and Faris so educators can mask screenshots, verify aggregate metrics, and review pre-filled scores without losing sight of the portal page. |
| `tabs` | permissions | Reads the active tab's URL and title to show which supported portal is currently open in the side panel badge, and captures the visible tab image when the educator explicitly clicks "Capture Active Tab" for local redaction. |
| `scripting` | permissions | Runs the extension's bundled page helper on the four approved Ministry of Education portals when the educator initiates a page layout check, privacy bounding-box scan, aggregate count read, or human-confirmed grade pre-fill. |
| `storage` | permissions | Saves the educator's revocable SERS pairing token, selected SERS workspace domain, and cached portal layout rules locally on the user's device only (never synced to Google accounts). |
| `alarms` | permissions | Periodically refreshes the signed portal layout rules every 6 hours and clears temporary local capture drafts every 30 minutes without keeping background processes running continuously. |
| `downloads` | optional_permissions | Requested only when the educator explicitly clicks to enable local export assistance in the Hadori + Faris tab so exported attendance sheets can be located locally without leaving the device. |
| `https://schools.madrasati.sa/*` | host_permissions | Allows educator-triggered evidence capture with local privacy masking and aggregate school KPI reads on the official Madrasati portal. |
| `https://noor.moe.gov.sa/*` | host_permissions | Allows educator-triggered evidence capture with local privacy masking, aggregate reads, and human-confirmed assisted grade pre-fill (never clicking Save) on the official Noor portal. |
| `https://hather-ui.moe.gov.sa/*` | host_permissions | Allows educator-triggered attendance summary reads and local Hadori-to-Faris reconciliation on the official Hadori portal. |
| `https://sshr.moe.gov.sa/*` | host_permissions | Allows educator-triggered local reading of approved staff permissions and leaves on the official Faris portal so approved permissions are subtracted locally before sending anonymous counts. |
| `https://*.sers.sa/*` | host_permissions | Allows the extension to authenticate with the educator's scoped pairing token and transmit locally redacted evidence images, aggregate KPIs, anonymized attendance summaries, and pre-fill audit counts to the educator's SERS workspace. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (only educator-initiated, locally redacted or aggregated school operational records transmitted to the user's own paired SERS workspace).

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No (student/staff IDs and names are masked or stripped locally on-device before upload) | No | Local on-device redaction and local ID matching only | No |
| Health info | No | No | Not applicable | No |
| Financial info | No | No | Not applicable | No |
| Authentication info | Pairing token only (scoped, 90-day revocable SERS token; zero portal passwords, OTPs, or cookies) | Yes (Bearer header to `https://*.sers.sa/*` only) | Authenticates user-initiated sync requests to the user's SERS account | No |
| Personal communications | No | No | Not applicable | No |
| Location | No | No | Not applicable | No |
| Web history | No | No | Only checks whether the current active tab matches one of the 4 supported MOE portals; never logs or transmits browsing history | No |
| User activity | No | No | No analytics, tracking, or telemetry of browsing behavior | No |
| Website content | Yes (only when user clicks capture/sync on the 4 supported portals: locally redacted PNG screenshots, aggregate numeric counters, anonymized staff attendance counts) | Yes (only to the user's paired `https://*.sers.sa/*` workspace upon explicit click) | Core functionality: school evidence library, aggregate KPI dashboard, and substitute-class scheduling | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://app.sers.sa/legal/privacy (mirrors `extensions/sers-companion/PRIVACY_POLICY.md`)

## Distribution

**Visibility**: Public
**Regions**: Saudi Arabia (and all regions where authorized Saudi school educators access SERS)

## Developer Info

**Publisher Name** [REQUIRED]
SERS Education Platform (منصة سيرس للتميز المدرسي)

**Contact Email** [REQUIRED]
privacy@sers.sa

**Support URL / Email** [RECOMMENDED]
https://app.sers.sa/account/companion

**Homepage URL** [RECOMMENDED]
https://app.sers.sa

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.5.0 | 2026-12-29 | Initial MV3 Side Panel release: local PII redaction & manual masking, AGGREGATES_ONLY KPI sync, local Hadori+Faris reconciliation with masked staff refs, and human-confirmed assisted pre-fill with hard never-click-save guard. | Draft |

## Review Notes

### Known Issues / Limitations
- Testing live portal flows requires an authorized Saudi Ministry of Education educator account on Noor, Madrasati, Hadori, or Faris, plus a SERS pairing token issued from `/account/companion`.
- The extension intentionally refuses to store or handle any Ministry of Education passwords, OTPs, Nafath codes, or session cookies; educators sign in to portals directly in their normal browser tab.
- All code is bundled inside the extension package. Remote updates consist exclusively of signed declarative layout rules (no remote executable scripts).
- The extension never uses `chrome.storage.sync`; all stored settings remain strictly local on the user's device.

### Rejection History
None (initial submission draft).
