# RoadVision AI Security Specification

## 1. Data Invariants
1. User PII (`email`, `phone`) is strictly isolated in `/users/{uid}/private/info` and is readable/writable only by the owning verified user or a verified Administrator.
2. Self-registration in `/users/{uid}` is constrained to `role == 'citizen'` unless modified by an Administrator, preventing client-side privilege escalation.
3. Every `road_reports` document requires a valid authenticated creator (`createdByUid == request.auth.uid` on create), bounded string lengths, valid coordinates, and server timestamps (`request.time`).
4. Terminal complaint states (`Closed`, `Rejected`) lock non-admin updates.
5. `notifications` list queries are enforced rule-side (`resource.data.userId == request.auth.uid || isAdmin()`).
6. Community confirmations are stored in `/road_reports/{reportId}/confirmations/{uid}` keyed by `request.auth.uid` to prevent duplicate vote flooding.
7. `audit_logs` are append-only by authenticated operational roles/admins and never deletable.

## 2. Dirty Dozen Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/road_reports/{id}`
2. Citizen creating `/users/{uid}` with `role: "admin"`
3. Shadow update adding `isAdminOverride: true` to `/road_reports/{id}`
4. Non-owner reading `/users/{otherUid}/private/info`
5. Unverified email account (`email_verified: false`) writing `/road_reports/{id}`
6. Updating `/road_reports/{id}` after status reaches `Closed` as non-admin
7. Injecting >1500 chars into `description` or >128 chars into document ID
8. Citizen assigning a maintenance team (`assignedTeamId`) on `/road_reports/{id}`
9. Client forging `createdAt` timestamp != `request.time`
10. Listing `/notifications` without matching `userId == request.auth.uid`
11. Deleting an `/audit_logs/{id}` entry
12. Non-admin modifying `/system_config/default`
