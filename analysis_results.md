# Complete Assessment Lifecycle Analysis & Testing Guide

To fully understand how the Candidate Portal and Admin/Teacher Portal interact with the underlying Docker services, you should perform an end-to-end (E2E) test. 

This guide breaks down exactly what you should do to test both sides, and explains the underlying data flow and system interactions at each step.

---

## Phase 1: The Candidate Experience (Taking the Exam)

**What to do:**
1. Open a normal browser window to `http://localhost:5173`.
2. Enter the Candidate Access Code: **`TEST-2026`**
3. Complete the proctoring setup (allow webcam/microphone permissions).
4. Answer the questions, intentionally switch tabs to trigger a proctoring warning, and then submit the exam.

**System Analysis (What happens under the hood):**
- **Authentication:** The React Frontend calls the Node.js Backend (`backend:4000`) to validate the access code. The Backend checks the Postgres database (`postgres:5432`) and generates a JWT.
- **Proctoring Initialization:** The Frontend connects to the Proctoring Service (`proctoring:7000`). It establishes a media stream. Webcam snapshots and desktop events are periodically saved to the Docker volume (`uploads:/app/uploads`).
- **Autosave & Code Execution:** When the candidate types Dart code, the Frontend sends it to the Backend. The Backend routes it to the `execution-worker`, which uses Redis to queue the job and Judge0 (if configured) to run the code securely.

```mermaid
sequenceDiagram
    participant C as Candidate (Browser)
    participant B as Backend API
    participant P as Proctoring Service
    participant DB as Postgres DB
    
    C->>B: Login (TEST-2026)
    B->>DB: Verify Access Code
    B-->>C: JWT + Attempt ID
    C->>P: Establish Proctoring Session
    loop Every few seconds
        C->>P: Upload webcam snapshot / Tab events
    end
    C->>B: Submit Exam
```

---

## Phase 2: The Teacher Experience (Reviewing the Exam)

**What to do:**
1. Open an **Incognito Window** (so your candidate session isn't overwritten).
2. Go to `http://localhost:5173/teacher/login`.
3. Enter the Teacher Access Code: **`TEACHER-2026`**
4. Click on the "Test Platform Exam" Question Set.
5. Click on the "Test Candidate" to view their submission.

**System Analysis (What happens under the hood):**
- **Data Aggregation:** The Backend fetches the student's final answers from Postgres.
- **Proctoring Retrieval:** The Backend requests the candidate's proctoring timeline (tab switches, face missing events) and media files from the Proctoring Service, merging them into a unified dashboard view for the teacher.
- **Grading:** The `grading-service` evaluates the candidate's code against the test cases stored in Postgres.

```mermaid
sequenceDiagram
    participant T as Teacher (Browser)
    participant B as Backend API
    participant P as Proctoring Service
    participant DB as Postgres DB
    
    T->>B: Fetch Question Set Data
    B->>DB: Query Students & Attempts
    T->>B: View Candidate Submission
    B->>P: Request Proctoring Media & Timeline
    P-->>B: Media URLs & Risk Flags
    B-->>T: Unified Candidate Report
```

---

## Phase 3: The Ephemeral Lifecycle (End, Archive, and Wipe)

**What to do:**
1. In the Teacher Dashboard, go back to the Question Set view.
2. Click **End Exam**.
3. Click **📦 Archive**. Wait for the ZIP file to download to your computer. Unzip it and inspect the contents (you will see the student's PDF and proctoring videos).
4. Click **Wipe Data**. 

**System Analysis (What happens under the hood):**
This is the core of the ephemeral architecture you built:
- **End Exam:** The Backend updates the Question Set status in Postgres to `ended`, permanently locking it from new student logins.
- **Archive Generation:** The Backend streams data into a ZIP archive in real-time. It talks to the Proctoring Service to download physical evidence, generates PDFs of the student answers, and sends the final `archive.zip` to the teacher's browser. It then marks `export_status = COMPLETE`.
- **Wipe Data:** 
  1. The Backend checks if `export_status == COMPLETE` (Safety Check).
  2. It sends an internal HTTP POST to the Proctoring Service to delete the physical files from the Docker volume.
  3. It executes a cascading SQL transaction to delete every trace of the exam (answers, attempts, students, sessions) from Postgres.

```mermaid
sequenceDiagram
    participant T as Teacher (Browser)
    participant B as Backend API
    participant P as Proctoring Service
    participant DB as Postgres DB
    
    T->>B: Archive Data
    B->>P: Stream physical evidence
    B->>B: Generate PDFs
    B-->>T: Download archive.zip
    
    T->>B: Wipe Data
    B->>P: Delete physical files (webcam/desktop)
    B->>DB: BEGIN Transaction
    DB-->>DB: Cascade Delete attempts, answers, students
    B->>DB: COMMIT Transaction
    B-->>T: Success! System is empty.
```
