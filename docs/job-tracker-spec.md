# JobPulse — Job Application Tracker with Gmail Auto-Sync

## Project Overview

A web app that helps job seekers track their job applications. The core differentiator: instead of manually updating application statuses, the app connects to the user's Gmail (read-only) and automatically detects job-related emails — application confirmations, interview invites, rejections, offers — then updates the matching application's status on the board.

I am a mid-level frontend developer (React, Next.js, TypeScript). This is a portfolio project, so code quality, architecture decisions, and polish matter as much as features. I will also use this app during my own job search.

## Tech Stack

- **Framework:** Next.js (App Router), TypeScript
- **Styling:** Tailwind CSS + shadcn/ui components
- **Database:** PostgreSQL (Neon or Supabase) with Prisma ORM (or Drizzle — recommend one and justify)
- **Auth:** Auth.js (NextAuth v5) with Google OAuth provider
- **Gmail access:** Gmail's watch API sends a notification through Google Pub/Sub the moment an email arrives, and Pub/Sub calls a webhook in your Next.js app. Real-time, more impressive, more setup. Build polling first, upgrade later.
- **Background jobs:** Vercel Cron for polling in v1 (Gmail push via Pub/Sub is a later upgrade)
- **Email classification:** Anthropic API (Claude Haiku) with structured JSON output
- **Drag and drop:** dnd-kit
- **Charts:** Recharts
- **Deployment:** Vercel
- **Validation:** Zod everywhere (forms, API inputs, LLM outputs)

## Build in Two Layers

### Layer 1 — Manual Tracker (complete, usable product on its own)

Build and polish this fully before starting Layer 2.

**Features:**

1. **Auth:** Sign in with Google. Each user sees only their own data.
2. **Applications CRUD:** An application has:
   - Company name, job title, job posting URL
   - Status: `SAVED | APPLIED | INTERVIEWING | OFFER | REJECTED | GHOSTED`
   - Date applied, location type (remote/hybrid/onsite), salary range (optional)
   - Free-text notes, CV version label
   - Timeline of events (status changes, notes added), each with timestamp and source (`MANUAL` or `EMAIL` later)
3. **Kanban board view:** Columns per status. Drag a card between columns to change status with optimistic updates (card moves instantly, server syncs in background, rolls back with a toast on failure).
4. **Table view:** Same data as a sortable, filterable table. Filters: status, location type, date range, text search. Filter state synced to URL query params so refresh/share preserves the view.
5. **Application detail page:** Full info, editable fields, event timeline, contacts (recruiter name/email), interview dates.
6. **Stats dashboard:** Applications per week/month, status distribution, response rate, interview conversion rate. 2–3 Recharts charts.
7. **Polish requirements:** Loading skeletons, empty states, error boundaries, mobile responsive, dark mode.

### Layer 2 — Gmail Auto-Sync

1. **Connect Gmail:** Separate consent step after login requesting `gmail.readonly`. Store refresh token encrypted. User can disconnect anytime; disconnecting deletes the token.
2. **Polling job:** Vercel Cron every 15–30 minutes per connected user. Fetch messages since last sync cursor (store Gmail `historyId` or last checked timestamp). Only fetch subject, sender, snippet, and body — never store raw email bodies in the database.
3. **Two-stage classification (cost control):**
   - **Stage A (cheap filter):** Quick relevance check — is this email job-application-related at all? Can be keyword prefilter + small LLM call on subject + snippet only.
   - **Stage B (extraction):** For relevant emails, send subject + body to Claude Haiku with a prompt that returns strict JSON:
     ```json
     {
       "category": "CONFIRMATION | INTERVIEW_INVITE | REJECTION | OFFER | RECRUITER_OUTREACH | IGNORE",
       "company": "string | null",
       "jobTitle": "string | null",
       "confidence": 0.0
     }
     ```
   - Validate LLM output with Zod. On parse failure, retry once, then send to review queue.
4. **Matching engine:** Fuzzy-match extracted company name against the user's existing applications (normalize casing, strip suffixes like Inc/Ltd/Pvt, handle ATS senders like greenhouse.io/lever.co sending on behalf of a company). 
   - High confidence match → auto-update status, log timeline event with source `EMAIL`.
   - No match + category is CONFIRMATION → auto-create a new application.
   - Low confidence → put in **Review Queue**.
5. **Review Queue UI:** "We think this email is about your TechCorp application — confirm or dismiss." User confirmation applies the update. This is a feature, not a fallback — build it well.
6. **Status transition rules:** Auto-updates only move status forward (e.g., never move OFFER back to APPLIED). A rejection email always wins. Manual edits always override auto-sync.
7. **Privacy page:** Clear statement in-app and in README: read-only scope, only classification results stored, raw emails never persisted, disconnect deletes tokens.

## Data Model (suggested starting point)

- `User` (from Auth.js)
- `GmailConnection` (userId, encrypted refresh token, lastSyncCursor, status)
- `Application` (userId, company, title, url, status, appliedAt, locationType, salaryRange, notes, cvVersion)
- `TimelineEvent` (applicationId, type, description, source: MANUAL|EMAIL, emailMessageId nullable, createdAt)
- `ReviewItem` (userId, extracted JSON, suggested applicationId nullable, emailMessageId, state: PENDING|CONFIRMED|DISMISSED)

## Non-Functional Requirements

- Server Components by default; `'use client'` only where interaction demands it (I want the bundle to reflect that)
- Server Actions for mutations, with Zod validation
- Sensible error handling on every external call (Gmail API, Anthropic API) — retries with backoff, no crashes on a single bad email
- A few tests on critical logic: the matching engine and the status transition rules at minimum
- Environment variables documented in `.env.example`
- Clean commit history, feature by feature

## What to Build First (suggested order)

1. Project scaffold, auth, DB schema, seed script
2. Applications CRUD + table view with URL-synced filters
3. Kanban board with dnd-kit and optimistic updates
4. Detail page + timeline
5. Stats dashboard
6. Polish pass (skeletons, empty states, errors, mobile, dark mode)
7. Gmail OAuth connect/disconnect flow
8. Polling cron + two-stage classification pipeline
9. Matching engine + auto-updates + review queue
10. Privacy page, README with architecture decisions, deploy

## Out of Scope (for now)

- Gmail push notifications via Pub/Sub (v2 upgrade, design the sync so it can swap in later)
- Outlook support
- Chrome extension for saving LinkedIn postings (possible v2)
- Email sending of any kind — the app never sends email
- Public launch / Google OAuth verification (test users only)

## Questions to Decide Together Before Coding

- Prisma vs Drizzle
- Neon vs Supabase (if Supabase, do we use its auth instead of Auth.js?)
- Exact Gmail query strategy for the polling job (label-based? sender-based? full inbox scan with prefilter?)
- How to encrypt refresh tokens at rest
