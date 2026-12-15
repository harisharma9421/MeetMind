# MeetMind 2.0 — Workspace Permissions Matrix

All workspace-scoped endpoints enforce role checks in Express backend middleware (`backend/middleware/rbac.js`) and database queries (`workspace_id` + `workspace_members` / `meeting_shares`).

| Capability / Action | Owner | Admin | Member | Viewer |
| --- | :---: | :---: | :---: | :---: |
| View workspace, projects, meetings, transcripts, summaries, tasks | ✓ | ✓ | ✓ | ✓ |
| Export PDF meeting reports & CSV action items | ✓ | ✓ | ✓ | ✓ |
| Query AI Meeting Assistant (scoped to authorized workspace) | ✓ | ✓ | ✓ | ✓ |
| View Analytics & AI Evaluation runs | ✓ | ✓ | ✓ | ✓ |
| Create meetings, upload/record audio, paste transcripts | ✓ | ✓ | ✓ | ✗ |
| Trigger Whisper transcription & Groq AI summarization | ✓ | ✓ | ✓ | ✗ |
| Edit transcripts, speaker labels, summaries, action items | ✓ | ✓ | ✓ | ✗ |
| Approve AI-generated summaries, decisions, risks, action items | ✓ | ✓ | ✓ | ✗ |
| Post comments on meetings and action items | ✓ | ✓ | ✓ | ✗ |
| Create & edit projects | ✓ | ✓ | ✓ | ✗ |
| Delete any meeting in workspace | ✓ | ✓ | Own only | ✗ |
| Share meetings with workspace members | ✓ | ✓ | Own / Edit | ✗ |
| Invite members, change Member/Viewer/Admin roles, remove members | ✓ | ✓ | ✗ | ✗ |
| Manage teams (`teams` & `team_members`) | ✓ | ✓ | ✗ | ✗ |
| View workspace audit logs | ✓ | ✓ | ✗ | ✗ |
| Update workspace settings & data retention policy | ✓ | ✓ | ✗ | ✗ |
| Promote/demote Owners or delete workspace | ✓ | ✗ | ✗ | ✗ |

### Enforcement Guarantees
1. **Default Deny:** Requests with `x-workspace-id` for a workspace the user is not a member of receive `403 Forbidden`.
2. **Direct Object Authorization:** Accessing `/api/meetings/:id` checks workspace membership (or explicit `meeting_shares` grant) before reading PostgreSQL or querying ChromaDB.
3. **Audit Trail:** Membership changes, invitations, workspace settings updates, shares, and deletions are written to `audit_logs`.
