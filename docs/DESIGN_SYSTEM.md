# MeetMind 2.0 — Design System & Stitch Screen Catalog (`Phase 1`)

**Google Stitch Project ID:** `5092883831558337704` (`MeetMind 2.0 — Enterprise AI Meeting Intelligence Platform`)  
**Google Stitch Design System Asset:** `assets/6267340450096245517` (`MeetMind Enterprise Design System`)

---

## 1. Visual Tokens

| Token | Value | Usage |
| --- | --- | --- |
| **Background / Surface** | `#F8FAFC` / `#FAF8FF` | App canvas & scrollable main viewport |
| **Card / Elevated Surface** | `#FFFFFF` | Cards, panels, tables, modals, sidebar, topbar |
| **Subtle Container** | `#F1F5F9` / `#F2F3FF` | Active tabs, hover rows, search inputs, subtle callouts |
| **Border / Hairline** | `#E2E8F0` / `#C7C4D8` | 1px card borders, dividers, table rules |
| **Primary Text (Ink)** | `#0F172A` / `#131B2E` | Headings, primary copy, KPI values |
| **Secondary Text** | `#475569` / `#464555` | Subtitles, metadata, labels |
| **Primary Accent** | `#4F46E5` (hover `#4338CA`) | Primary CTAs, active nav states, focus rings, chart series |
| **Secondary Accent** | `#0EA5E9` | Secondary chart series, transcribing/live indicators |
| **Semantic Status** | Emerald `#059669`, Amber `#D97706`, Rose `#E11D48` | Approved/Completed, Pending Review/In Progress, Failed/Destructive |
| **Typography** | `Plus Jakarta Sans` (headings), `Inter` (body/UI), `JetBrains Mono` (timestamps/metrics) | Loaded in `frontend/index.html` |
| **Radius** | `8px` (`rounded-lg`), `12px` (`rounded-xl`) | Consistent enterprise geometry |

---

## 2. Stitch Screen References -> 19 MeetMind 2.0 Routes

| # | Required Screen | Stitch Screen ID | Frontend Route |
| --- | --- | --- | --- |
| 1 | Landing page | `82ba5d67809a4ed995e44d36e5ece860` | `/landing` (or `/` when signed out) |
| 2 | Login and registration | `82ba5d67809a4ed995e44d36e5ece860` | `/login`, `/register` |
| 3 | Workspace onboarding | `9084818478eb4d5da880de591d275dde` | `/onboarding` & banner on `/` |
| 4 | Main dashboard | `50619cf19a1c44f5b6275ca6fe5047a2` | `/` |
| 5 | Meeting library | `3c494fb07781435796afab9ec014cda0` | `/meetings` |
| 6 | Meeting recorder | `3c494fb07781435796afab9ec014cda0` | `/recorder` (and `/upload` alias) |
| 7 | Meeting detail workspace | `a41aeec563e44f7c903e692c8c746352` | `/meeting/:id` |
| 8 | Transcript editor | `a41aeec563e44f7c903e692c8c746352` | Integrated in `/meeting/:id` |
| 9 | AI meeting assistant | `949d27af78ce4230af91caead589105a` | `/assistant` |
| 10 | Action item management | `374815c6a0af445f86ef39011c89d12b` | `/tasks` |
| 11 | Kanban board | `374815c6a0af445f86ef39011c89d12b` | `/tasks?view=kanban` / `/kanban` |
| 12 | Calendar | `374815c6a0af445f86ef39011c89d12b` | `/tasks?view=calendar` / `/calendar` |
| 13 | Meeting analytics | `4e1b4c0543f84105a94dd110006d744e` | `/analytics` (plus `/reports` preserved) |
| 14 | Knowledge base | `949d27af78ce4230af91caead589105a` | `/knowledge-base` |
| 15 | AI evaluation dashboard | `4e1b4c0543f84105a94dd110006d744e` | `/evaluations` |
| 16 | Workspace & member management | `9084818478eb4d5da880de591d275dde` | `/team` |
| 17 | Notifications | `3eb77e485c324988a6ba5d856f9fde0f` | `/notifications` |
| 18 | Settings | `3eb77e485c324988a6ba5d856f9fde0f` | `/settings` |
| 19 | System health dashboard | `3eb77e485c324988a6ba5d856f9fde0f` | `/system-health` |
