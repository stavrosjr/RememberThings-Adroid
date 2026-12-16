# RememberThings Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: Any unspecified collection or path is strictly denied (`read, write: if false`).
2. **Verified Users Only for Writes**: All client mutations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Private User Pointers**: `/users/{userId}` can only be read, created, updated, or deleted by `request.auth.uid == userId`. Listing `/users` is denied.
4. **Secret Invite Code Lookup**: `/invites/{inviteCode}` forbids `list` queries so invite codes cannot be enumerated; `get` requires knowing the exact 8–24 character uppercase alphanumeric code.
5. **Master Gate Membership**: Every sub-resource (`/profiles`, `/events`, `/reminders`, `/letters`, `/timetables`, `/workRotas`, `/access`) under `/households/{householdId}` requires an active membership document at `/households/{householdId}/access/$(request.auth.uid)`. Removal immediately revokes all access.
6. **Atomic Household Bootstrap**: Creating `/households/{householdId}` requires atomically creating the creator's `owner` access record and the initial `/invites/{inviteCode}` document in the same batch (`existsAfter`).
7. **Proof-of-Invite on Join**: Joining an existing household as `member` requires supplying `joinedViaCode` equal to the household's live `inviteCode` verified against `/invites/{code}`. Self-assigning `role: "owner"` on an existing household is forbidden.
8. **Immutable Ownership & Temporal Integrity**: `ownerId`, `createdBy`, `householdId`, `userId`, and `createdAt` cannot be modified after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
9. **Strict Schema & Bounds**: Every string checks `.size()`, every ID checks `^[a-zA-Z0-9_\-]+$`, every array checks max length and boundary-element schema, timetable lesson `ingredientsEnabled` (`bool`) and `ingredientsText` (`<= 800` chars) are bounded, and `hasOnly` prevents shadow fields.
10. **Account-to-Profile Pairing Integrity**: `HouseholdAccess.linkedProfileId` may only be updated by the signed-in user (`request.auth.uid == memberUid`) or the household owner (`isHouseholdOwner(householdId)`), and non-empty values must reference an existing profile in the same household.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection** (`events` create): Valid event payload + `"isAdmin": true` -> `PERMISSION_DENIED`.
2. **Identity Spoofing** (`events` create): Valid event payload with `"createdBy": "victim_uid"` while signed in as `attacker_uid` -> `PERMISSION_DENIED`.
3. **Privilege Escalation on Join** (`access` create): Non-owner joins existing household with `"role": "owner"` -> `PERMISSION_DENIED`.
4. **Blind Household Join Without Invite** (`access` create): Attacker joins existing household with `"joinedViaCode": "FAKECODE99"` -> `PERMISSION_DENIED`.
5. **Cross-Household Read** (`events` get/list): Signed-in user in Household A queries `/households/householdB/events` -> `PERMISSION_DENIED`.
6. **Invite Code Enumeration** (`invites` list): Signed-in user runs `getDocs(collection(db, 'invites'))` -> `PERMISSION_DENIED`.
7. **Unverified Email Write** (`households` create): Authenticated token with `email_verified: false` -> `PERMISSION_DENIED`.
8. **Client-Forged Timestamp** (`events` create): Valid event with `createdAt` set to a past client timestamp instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
9. **Immutable Field Tampering** (`events` update): Co-parent attempts to alter `createdBy` or `householdId` during an update -> `PERMISSION_DENIED`.
10. **Inverted Date Range** (`events` create): `startDate: "2026-12-20"`, `endDate: "2026-12-10"` -> `PERMISSION_DENIED`.
11. **Unsafe Source URL Scheme** (`events` create): `sourceUrl: "javascript:alert(1)"` -> `PERMISSION_DENIED`.
12. **Resource Exhaustion / ID Poisoning** (`reminders` create): 200-character doc ID or 5,000-character `notes` string or 30 `checklist` items -> `PERMISSION_DENIED`.
13. **Cross-Account Pairing Hijack** (`access` update): Non-owner member attempts to modify another user's `linkedProfileId` -> `PERMISSION_DENIED`.
