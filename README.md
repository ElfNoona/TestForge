# KRS Assessment Platform

A highly resilient, proctored code-assessment platform designed for the KIIT Recruitment System. It supports multiple question types (MCQ, output prediction, full coding), automatic execution of Dart code via Judge0, real-time proctoring with webcams and screen capturing, and high-concurrency robust load balancing.

## Core Features

- **Resilient Exam State**: Exactly like Google Forms. If a student loses their internet connection, closes the tab, or reloads their browser, their exact state (answers, code, and active question index) is immediately restored from local `sessionStorage` and background autosaves, ensuring absolutely zero data loss.
- **Judge0 Code Execution**: Fully sandboxed code compilation and execution for Dart/Flutter questions using the Judge0 engine, backed by BullMQ + Redis for stable load-balancing during traffic spikes.
- **Strict Proctoring Engine**: 
  - Validates WebRTC, Camera, and Fullscreen permissions before an exam begins.
  - Generates critical timeline alerts for cheating events (copying, pasting, tab hiding, exiting fullscreen).
  - Intermittently uploads webcam and screen captures to Cloudflare R2 / AWS S3 via pre-signed URLs.
- **Security & Integrity**: Desktop-only enforcement using user-agent and viewport blocking. Hardened with global security headers and Cloudflare edge-level rate-limiting.
- **Teacher Dashboard**: Monitor active sessions, completion rates, and proctoring alerts in real time. Features a Global Reset button to destructively wipe all databases and storage buckets for clean slates between different batches of tests.

---

## High-Level Architecture

The system is composed of several independent microservices deployed via Docker Compose to ensure resilience:

```
                      +------------------+
                      |  React Frontend  |
                      |   (Vite + TS)    |
                      +---------+--------+
                                |
          +---------------------+---------------------+
          |                                           |
+---------v---------+                       +---------v---------+
|   Assessment API  |                       | Proctoring Engine |
|  (Express, Node)  |                       |  (Express, Node)  |
+---------+---------+                       +---------+---------+
          |                                           |
+---------v---------+                       +---------v---------+
|  PostgreSQL 16 DB |                       |  Redis + BullMQ   |
+---------+---------+                       +---------+---------+
          |                                           |
+---------v---------+                       +---------v---------+
|  Grading Service  |                       |      Judge0       |
+-------------------+                       +-------------------+
```

### Data Ownership
| Service | Owns |
|---|---|
| **Assessment API** | `questions`, `question_sets`, `attempts`, `answers`, `students` |
| **Grading Service** | Evaluation jobs, grading rules, automatic scores |
| **Judge0** | Code execution, sandboxing, test results, resource limits |
| **Proctoring Service** | `proctoring_sessions`, `proctoring_events`, incidents, media metadata |

---

## Quick Start (Local Dev)

### Prerequisites
- Docker & Docker Compose v2
- Node.js >= 20

### 1. Configure environment
```bash
cp .env.example .env
# Edit .env — fill in JWT_SECRET, DB credentials, and storage provider keys
```

### 2. Start all containerised services
```bash
docker compose up -d --build
# Starts: postgres, redis, backend, judge0 (server + worker), grading-service, proctoring
```

### 3. Run the frontend
```bash
cd frontend
npm install
npm run dev          # ➔ http://localhost:5173
```

### 4. Bootstrap the backend schema (first time only)
```bash
cd backend
npm run db:migrate
```

---

## Assessment State Management

The platform utilizes a hybrid local/server state management architecture to guarantee persistence:

1. **Autosave Cycle**: `ExamPage.tsx` automatically pushes the user's `answers` dictionary to the backend (`POST /attempts/:id/answers`) every 30 seconds if dirty.
2. **Local Session Cache**: Every keystroke updates `sessionStorage`. If the user hits reload or loses power *before* the 30-second server push, `sessionStorage` instantly recovers the active question index and all unpushed text.
3. **Resumption**: Upon a fresh login, `AuthContext` restores the JWT from `sessionStorage` (preventing 401s), while the backend re-attaches the user to their active database attempt.

## Proctoring Evidence Flow

```
Candidate Browser
        |
        ├─▶ WebSocket telemetry ──▶ proctoring :7000 ──▶ Redis/BullMQ ──▶ PostgreSQL
        |   (TAB_HIDDEN, COPY, PASTE, FULLSCREEN_EXITED)
        |
        └─▶ Media snapshots (every 60s webcam / 120s screen)
             |
             ├─▶ POST /api/v1/media/upload-url  ──▶ proctoring generates presigned URL
             ├─▶ PUT <presigned-url> (binary JPEG direct to S3/R2)
             └─▶ POST /api/v1/media/:id/complete ──▶ proctoring verifies & stores metadata
```

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, TypeScript, `@monaco-editor/react` |
| Backend API | Node.js 20, Express 5, PostgreSQL 16, `pg` |
| Job Queue | Redis 7, BullMQ |
| Code Sandbox | Judge0 Extra (Docker) |
| Proctoring Telemetry | `ws` library, JWT handshake |
| Evidence Storage | AWS S3 `ap-south-1` / Cloudflare R2 |
| Orchestration | Docker Compose |

---

*Developed for the KIIT Recruitment System.*
