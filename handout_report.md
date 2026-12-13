# KRS Test Platform Architecture & Codebase Report

This document serves as a comprehensive handout detailing the architecture, folder structure, and file-level analysis of the **KIIT Recruitment System (KRS) Exam Platform**. 

## 1. High-Level Architecture Overview

The platform is designed as a **Microservices-oriented Web Application** built primarily on the Node.js ecosystem (Express, React, Vite) and orchestrated using Docker Compose. 

### Core Components
* **Frontend Apps (React/Vite):** Includes the student-facing exam interface and an admin dashboard.
* **Backend Core (Express):** The central nervous system handling authentication, exam logic, data persistence, and administrative APIs.
* **Proctoring Service (WebSockets):** A dedicated, high-performance Node.js service managing real-time student monitoring, event tracking (tab switches, disconnects), and media (webcam snapshots) ingestion.
* **Grading Subsystem (BullMQ & Judge0):** An asynchronous pipeline. The backend drops code execution requests into a Redis queue. The `execution-worker` picks them up and calls the `grading-service`, which securely executes the code against a **Judge0** instance.
* **Infrastructure:** PostgreSQL (Primary Database), Redis (Queue & Caching), and local/S3 storage for proctoring evidence.

---

## 2. Component Breakdown & Folder Analysis

### 📁 `/frontend` (Student Portal)
This is the main student-facing web application built with React, Vite, and TypeScript.
* **`src/components/`**: Reusable UI elements (buttons, modals, layout wrappers).
* **`src/pages/`**: The main views (e.g., Login, Dashboard, Exam Environment).
* **`src/proctoring/`**: The client-side proctoring logic.
  * `ProctoringManager.ts` & `ProctoringSocket.ts`: Establishes a persistent WebSocket connection to the backend to track student presence.
  * `ProctoringMediaManager.ts`: Handles periodic webcam snapshots and uploads them via HTTP to the proctoring service.
* **`src/utils/`**: Helpers, API clients (`api.ts`), and configuration files.

### 📁 `/admin` (Teacher/Admin Dashboard)
A separate frontend application (or specific routes) dedicated to exam administrators.
* **Purpose**: Allows teachers to create question sets, monitor active proctoring sessions, flag cheating, and export student reports (ZIP files with PDFs and media).

### 📁 `/backend` (Core API)
The primary Express.js REST API server.
* **`src/db/`**: Database connection logic and migration scripts (`migrate.js`) to set up PostgreSQL schemas.
* **`src/middleware/`**: Express middlewares for JWT authentication, role-based access control, and error handling.
* **`src/routes/`**: Route definitions.
  * `admin.js`: Administrative routes (creating exams, fetching student lists, exporting ZIP archives).
  * `attempts.js`: Logic for starting exams, submitting answers, and auto-submitting when time runs out.
  * `questions.js`: Question fetching logic.
* **`src/services/`**: Business logic.
  * `queue.js`: Configures the BullMQ instance connected to Redis for submitting asynchronous code execution jobs.
* **`package.json`**: Lists dependencies like `express`, `pg` (PostgreSQL), `jsonwebtoken`, `archiver` (for ZIPs), and `pdfkit`.

### 📁 `/proctoring` (Real-time Monitoring Service)
A decoupled Node.js service specifically handling high-throughput WebSockets and media uploads so the core backend doesn't bottleneck during massive concurrent exams.
* **`src/websocket/`**: 
  * `proctoring.socket.js`: Handles incoming WS connections, tracking student statuses (`ACTIVE`, `DEGRADED`, `DISCONNECTED`).
* **`src/routes/`**: HTTP endpoints for media ingestion (`upload.js`, `media.js`).
* **`src/storage/`**: Adapters allowing proctoring media to be saved locally (`local.storage.js`) or to cloud buckets (`s3.storage.js`, `r2.storage.js`).
* **`src/workers/`**: Background jobs specific to proctoring (e.g., cleaning up old media).
* **`docs/`**: Extensive documentation on rehearsal deployment, readiness checklists, and soaking tests.

### 📁 `/execution-worker` (Async Job Processor)
A lightweight Node.js script.
* **`src/index.js`**: Connects to the Redis `code-execution` queue using BullMQ. It pops jobs containing student code, proxies them to the grading service, and reports the output back to Redis for the backend to fetch.

### 📁 `/grading-service` (Judge0 Proxy)
A middleman service between the worker and the actual Judge0 execution engine.
* **`src/routes/grading.js`**: Receives execution requests, formats them according to Judge0's API, and fires the HTTP request.
* **`src/services/judge0.js`**: The HTTP client wrapper for communicating with the Judge0 container.
* **`src/services/languages.js`**: Maps standard programming language names (e.g., 'python', 'cpp') to Judge0's specific compiler IDs.

### 📁 `/tests` (Integration & Load Testing)
A suite of automated tests to ensure the platform can handle concurrent users.
* Contains scripts to test concurrency (`02_concurrency.test.js`), load testing (`04_load_test.test.js`), and interactions with Judge0 (`05_real_judge0.test.js`).

---

## 3. Communication & Data Flow

1. **Static Serving**: The Frontend is built statically and hosted on Vercel. 
2. **API Calls**: The frontend makes HTTP REST calls to the `backend` via a Cloudflare Tunnel (e.g., `api.kiitroboticsociety.in`).
3. **Proctoring**: The frontend opens a direct WebSocket connection and makes HTTP POSTs to the `proctoring` service (e.g., `proctoring.kiitroboticsociety.in`).
4. **Code Execution Pipeline**:
   * Frontend sends code to `backend`.
   * `backend` places the job in Redis.
   * `execution-worker` pulls the job, sends it to `grading-service`.
   * `grading-service` talks to `Judge0`.
   * The result travels all the way back up the chain to the student.

## 4. Key Deployment Artifacts
* **`docker-compose.yml`**: The root manifest orchestrating the local dev and production environment. It binds PostgreSQL, Redis, backend, proctoring, execution-worker, and grading-service together on a shared Docker network, ensuring they can communicate via internal hostnames (e.g., `http://proctoring:7000`).
