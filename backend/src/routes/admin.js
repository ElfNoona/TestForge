'use strict'

/**
 * routes/admin.js — teacher-authenticated routes for admin operations.
 *
 * GET  /admin/students                        — list all students
 * POST /admin/students                        — upsert a student record
 * GET  /admin/question-sets                   — list question sets
 * POST /admin/question-sets                   — create a new question set
 * POST /admin/question-sets/:id/questions     — bulk-upload questions (transactional)
 * POST /admin/question-sets/:id/publish       — publish a draft question set
 * GET  /admin/question-sets/:id/questions     — list questions in a set
 */

const { Router } = require('express')
const jwt = require('jsonwebtoken')
const { requireTeacherAuth } = require('../middleware/auth')
const db = require('../db')
const multer = require('multer')
const XLSX = require('xlsx')
const pdfParse = require('pdf-parse')
const mammoth = require('mammoth')
const aiParser = require('../services/aiParser')
const { generateStudentPdfBuffer } = require('../services/pdf.generator')
const PDFDocument = require('pdfkit')
const archiver = require('archiver')

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
})

const router = Router()

// ── GET /admin/students ──────────────────────────────────────────────────────
router.get('/students', requireTeacherAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT
         s.id, s.name, s.access_code, s.slot_id, s.question_set_id, s.created_at,
         a.id AS "attemptId",
         CASE
           WHEN a.submitted_at IS NOT NULL THEN 'submitted'
           WHEN a.id IS NOT NULL THEN 'active'
           ELSE NULL
         END AS "attemptStatus"
       FROM students s
       LEFT JOIN LATERAL (
         SELECT id, submitted_at
         FROM attempts
         WHERE student_id = s.id
         ORDER BY start_time DESC
         LIMIT 1
       ) a ON true
       ORDER BY s.name ASC`
    )
    res.json({ students: result.rows })
  } catch (err) { next(err) }
})

// ── POST /admin/students/upload ──────────────────────────────────────────────
router.post('/students/upload', requireTeacherAuth, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Missing file' })
    }

    const ext = req.file.originalname.split('.').pop().toLowerCase()
    if (!['csv', 'xlsx', 'xls'].includes(ext)) {
      return res.status(400).json({ error: 'Unsupported file type. Please upload a .csv or .xlsx file.' })
    }

    let wb
    try {
      wb = XLSX.read(req.file.buffer, { type: 'buffer' })
    } catch (e) {
      return res.status(400).json({ error: 'Failed to parse file. Ensure it is a valid spreadsheet.' })
    }

    const ws = wb.Sheets[wb.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json(ws)

    let inserted = 0
    let failed = 0
    const errors = []

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const { name, access_code, slot_id, question_set_id, roll_number } = row

      if (!name || !access_code) {
        failed++
        errors.push({ row: i + 1, error: 'missing name or access_code', data: row })
        continue
      }

      try {
        await db.query(
          `INSERT INTO students (name, access_code, slot_id, question_set_id, roll_number)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (access_code) DO UPDATE SET
             name             = EXCLUDED.name,
             slot_id          = EXCLUDED.slot_id,
             question_set_id  = EXCLUDED.question_set_id,
             roll_number      = EXCLUDED.roll_number`,
          [name, access_code, slot_id || null, question_set_id || null, roll_number || null]
        )
        inserted++
      } catch (err) {
        failed++
        errors.push({ row: i + 1, error: err.message, data: row })
      }
    }

    res.status(200).json({
      total: rows.length,
      inserted,
      failed,
      errors
    })
  } catch (err) { next(err) }
})

// ── POST /admin/students ─────────────────────────────────────────────────────
router.post('/students', requireTeacherAuth, async (req, res, next) => {
  try {
    const { name, rollNumber, kiitEmail, accessCode, slotId, questionSetId } = req.body
    if (!name || !accessCode) {
      return res.status(400).json({ error: 'name and accessCode are required' })
    }

    const result = await db.query(
      `INSERT INTO students (name, roll_number, kiit_email, access_code, slot_id, question_set_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (access_code) DO UPDATE SET
         name             = EXCLUDED.name,
         roll_number      = EXCLUDED.roll_number,
         kiit_email       = EXCLUDED.kiit_email,
         slot_id          = EXCLUDED.slot_id,
         question_set_id  = EXCLUDED.question_set_id
       RETURNING id, name, roll_number, kiit_email, access_code, slot_id, question_set_id`,
      [name, rollNumber || null, kiitEmail || null, accessCode, slotId || null, questionSetId || null]
    )
    res.status(201).json({ student: result.rows[0] })
  } catch (err) { next(err) }
})

// ── GET /admin/question-sets ─────────────────────────────────────────────────
router.get('/question-sets', requireTeacherAuth, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT qs.id, qs.name, qs.version, qs.status, qs.created_at, qs.published_at,
              COUNT(q.id)::int AS question_count
       FROM question_sets qs
       LEFT JOIN questions q ON q.question_set_id = qs.id
       GROUP BY qs.id
       ORDER BY qs.created_at DESC`
    )
    res.json({ questionSets: result.rows })
  } catch (err) { next(err) }
})

// ── POST /admin/parse-document ───────────────────────────────────────────────
router.post('/parse-document', requireTeacherAuth, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Missing file' })
    }
    const ext = req.file.originalname.split('.').pop().toLowerCase()
    let extractedText = ''

    if (ext === 'pdf') {
      const data = await pdfParse(req.file.buffer)
      extractedText = data.text
    } else if (ext === 'docx') {
      const result = await mammoth.extractRawText({ buffer: req.file.buffer })
      extractedText = result.value
    } else {
      return res.status(400).json({ error: 'Unsupported file type. Please upload a .pdf or .docx file.' })
    }

    if (!extractedText.trim()) {
      return res.status(400).json({ error: 'Failed to extract text from the document.' })
    }

    const questions = await aiParser.parseQuestionsWithAI(extractedText)
    res.status(200).json({ questions })
  } catch (err) {
    next(err)
  }
})

// ── POST /admin/question-sets ────────────────────────────────────────────────
router.post('/question-sets', requireTeacherAuth, async (req, res, next) => {
  try {
    const { name, durationSeconds, proctoringEnabled } = req.body
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'name is required' })
    }

    const duration = typeof durationSeconds === 'number' && durationSeconds > 0 ? durationSeconds : 7200;
    const isProctoringEnabled = typeof proctoringEnabled === 'boolean' ? proctoringEnabled : true;

    const result = await db.query(
      `INSERT INTO question_sets (name, duration_seconds, proctoring_enabled) VALUES ($1, $2, $3) RETURNING *`,
      [name.trim(), duration, isProctoringEnabled]
    )
    res.status(201).json({ questionSet: result.rows[0] })
  } catch (err) { next(err) }
})

// ── POST /admin/question-sets/:id/publish ────────────────────────────────────
router.post('/question-sets/:id/publish', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params

    // Only draft sets can be published
    const check = await db.query(
      `SELECT status FROM question_sets WHERE id = $1`, [id]
    )
    if (check.rows.length === 0) return res.status(404).json({ error: 'Question set not found' })
    if (check.rows[0].status !== 'draft') {
      return res.status(409).json({ error: `Cannot publish a set with status '${check.rows[0].status}'` })
    }

    const result = await db.query(
      `UPDATE question_sets
       SET status = 'published', published_at = now()
       WHERE id = $1
       RETURNING *`,
      [id]
    )
    res.json({ questionSet: result.rows[0] })
  } catch (err) { next(err) }
})

// ── POST /admin/question-sets/:id/end ────────────────────────────────────────
router.post('/question-sets/:id/end', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params
    const check = await db.query(`SELECT status FROM question_sets WHERE id = $1`, [id])
    if (check.rows.length === 0) return res.status(404).json({ error: 'Question set not found' })
    if (check.rows[0].status === 'ended' || check.rows[0].status === 'archived') {
      return res.status(400).json({ error: 'Question set is already ended' })
    }

    // Auto-submit all active attempts for this question set
    const activeAttemptsRes = await db.query(
      `SELECT a.id 
       FROM attempts a
       JOIN students s ON s.id = a.student_id
       WHERE s.question_set_id = $1 AND a.submitted_at IS NULL`,
      [id]
    )

    if (activeAttemptsRes.rows.length > 0) {
      const attemptIds = activeAttemptsRes.rows.map(row => row.id)
      
      // Update DB to mark them as submitted
      await db.query(
        `UPDATE attempts SET submitted_at = now() WHERE id = ANY($1)`,
        [attemptIds]
      )

      // Notify proctoring service asynchronously to end sessions
      const proctoringUrl = process.env.PROCTORING_SERVICE_URL || 'http://localhost:7000'
      const serviceKey = process.env.INTERNAL_SERVICE_KEY || 'dev-service-key'
      
      Promise.allSettled(attemptIds.map(attemptId => 
        fetch(`${proctoringUrl}/internal/sessions/${attemptId}/end`, {
          method: 'POST',
          headers: { 'X-Service-Key': serviceKey }
        })
      )).catch(err => console.error('[admin-end-test] Error auto-ending proctoring sessions:', err))
    }

    const result = await db.query(
      `UPDATE question_sets SET status = 'ended' WHERE id = $1 RETURNING *`,
      [id]
    )
    res.json({ questionSet: result.rows[0], autoSubmittedCount: activeAttemptsRes.rows.length })
  } catch (err) { next(err) }
})

// Helper to generate the canonical JSON structure
async function generateExportJson(id) {
  const qsRes = await db.query(`SELECT id, name, duration_seconds, status, created_at, proctoring_enabled FROM question_sets WHERE id = $1`, [id]);
  if (qsRes.rows.length === 0) return null;
  const qs = qsRes.rows[0];

  const studentsRes = await db.query(
    `SELECT id, name, roll_number, kiit_email, access_code FROM students WHERE question_set_id = $1`, [id]
  );
  const studentsList = studentsRes.rows;

  const studentIds = studentsList.map(s => s.id);
  let attemptsList = [];
  if (studentIds.length > 0) {
    const attemptsRes = await db.query(
      `SELECT id, student_id, start_time, submitted_at, duration_seconds FROM attempts WHERE student_id = ANY($1)`, [studentIds]
    );
    attemptsList = attemptsRes.rows;
  }

  const attemptIds = attemptsList.map(a => a.id);
  let answersList = [];
  let gradesList = [];
  let proctoringSessionsList = [];
  if (attemptIds.length > 0) {
    const ansRes = await db.query(`SELECT id, attempt_id, question_id, answer_text, saved_at FROM answers WHERE attempt_id = ANY($1)`, [attemptIds]);
    answersList = ansRes.rows;

    const gradeRes = await db.query(`SELECT attempt_id, question_id, auto_score, max_score, teacher_score, teacher_comment FROM grades WHERE attempt_id = ANY($1)`, [attemptIds]);
    gradesList = gradeRes.rows;

    const proctoringRes = await db.query(`SELECT attempt_id, risk_score, tab_switch_count, fullscreen_exit_count, window_blur_count, copy_count, paste_count, camera_interruptions, screen_interruptions FROM proctoring_sessions WHERE attempt_id = ANY($1)`, [attemptIds]);
    proctoringSessionsList = proctoringRes.rows;
  }

  const qRes = await db.query(`SELECT id, type, prompt, marks, options, starter_code, correct_answer, order_index FROM questions WHERE question_set_id = $1 ORDER BY order_index ASC`, [id]);
  const questionsList = qRes.rows;

  return {
    export_version: 1,
    exported_at: new Date().toISOString(),
    question_set: {
      id: qs.id,
      name: qs.name,
      duration_seconds: qs.duration_seconds,
      status: qs.status,
      created_at: qs.created_at,
      proctoring_enabled: qs.proctoring_enabled
    },
    students: studentsList.map(student => {
      const attempt = attemptsList.find(a => a.student_id === student.id);
      let answers = [];
      if (attempt) {
        answers = questionsList.map(q => {
          const ans = answersList.find(a => a.attempt_id === attempt.id && a.question_id === q.id);
          const grade = gradesList.find(g => g.attempt_id === attempt.id && g.question_id === q.id);
          return {
            question_id: q.id,
            question_type: q.type,
            question_order: q.order_index,
            prompt: q.prompt,
            marks: q.marks,
            options: q.options || undefined,
            correct_answer: q.correct_answer || undefined,
            starter_code: q.starter_code || undefined,
            answer_text: ans ? ans.answer_text : null,
            saved_at: ans ? ans.saved_at : null,
            auto_score: grade ? grade.auto_score : null,
            teacher_score: grade ? grade.teacher_score : null,
            teacher_comment: grade ? grade.teacher_comment : null
          };
        });
      }
      return {
        student: {
          id: student.id,
          name: student.name,
          roll_number: student.roll_number,
          kiit_email: student.kiit_email,
          access_code: student.access_code
        },
        attempt: attempt ? {
          id: attempt.id,
          start_time: attempt.start_time,
          submitted_at: attempt.submitted_at,
          duration_seconds: attempt.duration_seconds
        } : null,
        proctoring_session: attempt ? proctoringSessionsList.find(p => p.attempt_id === attempt.id) || null : null,
        answers: answers
      };
    })
  };
}
// ── GET /admin/question-sets/:id/export/json ─────────────────────────────────
router.get('/question-sets/:id/export/json', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    const exportJson = await generateExportJson(id);
    if (!exportJson) return res.status(404).json({ error: 'Question set not found' });
    res.json(exportJson);
  } catch (err) { next(err) }
});

// ── GET /admin/question-sets/:id/export/archive ──────────────────────────────
router.get('/question-sets/:id/export/archive', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    
    const qsRes = await db.query(`SELECT status FROM question_sets WHERE id = $1`, [id]);
    if (qsRes.rows.length === 0) return res.status(404).json({ error: 'Question set not found' });
    
    if (qsRes.rows[0].status !== 'ended' && qsRes.rows[0].status !== 'archived') {
      return res.status(400).json({ error: 'Cannot export an active question set. Please end it first.' });
    }

    const exportJson = await generateExportJson(id);
    if (!exportJson) return res.status(404).json({ error: 'Question set not found' });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename=assessment_${id.substring(0,8)}_export.zip`);
    const { ZipArchive } = require('archiver');
    const archive = new ZipArchive({ zlib: { level: 6 } });
    
    res.on('finish', async () => {
      // Mark export as COMPLETE in DB ONLY after successful stream
      try {
        await db.query(`UPDATE question_sets SET export_status = 'COMPLETE' WHERE id = $1`, [id]);
        console.log(`[export] Successfully finalized export archive for question set ${id}`);
      } catch (e) {
        console.error(`[export] Error updating export_status:`, e);
      }
    });

    archive.on('error', err => {
      console.error(`[export] Archive error:`, err);
    });

    archive.pipe(res);

    // 1. Add canonical JSON
    archive.append(JSON.stringify(exportJson, null, 2), { name: 'assessment_data.json' });

    // 2. Fetch all proctoring sessions for these students
    const studentIds = exportJson.students.map(s => s.student.id);
    let proctoringSessions = [];
    if (studentIds.length > 0 && exportJson.question_set.proctoring_enabled) {
      const pRes = await db.query(`SELECT id, student_id FROM proctoring_sessions WHERE student_id = ANY($1) AND assessment_id = $2`, [studentIds, id]);
      proctoringSessions = pRes.rows;
    }

    const proctoringUrl = process.env.PROCTORING_SERVICE_URL || 'http://localhost:7000';

    // 3. For each session, fetch media files
    for (const session of proctoringSessions) {
      const studentInfo = exportJson.students.find(s => s.student.id === session.student_id);
      const studentLabel = studentInfo ? (studentInfo.student.roll_number || studentInfo.student.id.substring(0,8)) : session.student_id.substring(0,8);
      const mediaPrefix = `proctoring_evidence/${studentLabel}`;

      const mediaRes = await db.query(`SELECT id, storage_key, media_type FROM proctoring_media WHERE proctoring_session_id = $1 AND status = 'VERIFIED'`, [session.id]);
      
      for (const media of mediaRes.rows) {
        try {
          const systemTeacherToken = jwt.sign({ email: 'system@krs.org', role: 'teacher' }, process.env.JWT_SECRET || 'change-me-in-production', { expiresIn: '1h' });
          const urlRes = await fetch(`${proctoringUrl}/api/v1/media/${media.id}/url`, {
            headers: { 'Authorization': `Bearer ${systemTeacherToken}` }
          });
          if (urlRes.ok) {
            const { downloadUrl } = await urlRes.json();
            let fullUrl = downloadUrl.startsWith('http') ? downloadUrl : `${proctoringUrl}${downloadUrl}`;
            
            // Robustness fix: If it's a local storage URL, bypass Cloudflare and route internally via docker network
            if (fullUrl.includes('/api/v1/media/local-download')) {
              const urlObj = new URL(fullUrl);
              fullUrl = `${proctoringUrl}/api/v1/media/local-download${urlObj.search}`;
            }
            
            const fileRes = await fetch(fullUrl);
            if (fileRes.ok) {
              const buffer = Buffer.from(await fileRes.arrayBuffer());
              archive.append(buffer, { name: `${mediaPrefix}/${media.id}.jpg` });
            }
          }
        } catch (e) {
          console.error(`[export] Error streaming media ${media.id}:`, e.message);
        }
      }
    }

    // 4. For each attempt, append lazily-generated PDF
    for (const studentData of exportJson.students) {
      if (!studentData.attempt) continue;
      
      const doc = new PDFDocument({ margin: 50 });
      const studentLabel = studentData.student.roll_number || studentData.student.id.substring(0,8);
      
      archive.append(doc, { name: `submissions/${studentLabel}_${studentData.attempt.id.substring(0,8)}.pdf` });
      
      doc.fontSize(20).text('Student Submission Report', { align: 'center' });
      doc.moveDown();
      doc.fontSize(12).text(`Name: ${studentData.student.name}`);
      doc.text(`Roll Number: ${studentData.student.roll_number || 'N/A'}`);
      doc.text(`Attempt ID: ${studentData.attempt.id}`);
      doc.moveDown();
      
      let totalMarks = 0;
      let earnedMarks = 0;

      for (const ans of studentData.answers) {
        doc.fontSize(14).font('Helvetica-Bold').text(`Q: ${ans.prompt}`);
        doc.fontSize(10).font('Helvetica').text(`Type: ${ans.question_type} | Max Marks: ${ans.marks}`);
        doc.moveDown(0.5);
        doc.fontSize(12).font('Helvetica-Bold').text('Student Answer:');
        doc.font('Helvetica').text(ans.answer_text || 'No answer provided');
        doc.moveDown(0.5);
        
        const score = ans.teacher_score !== null ? Number(ans.teacher_score) : (ans.auto_score !== null ? Number(ans.auto_score) : 0);
        totalMarks += Number(ans.marks);
        earnedMarks += score;
        
        doc.font('Helvetica-Bold').text(`Score: ${score} / ${ans.marks}`);
        doc.moveDown();
      }
      doc.fontSize(16).font('Helvetica-Bold').text(`Total Score: ${earnedMarks} / ${totalMarks}`, { align: 'right' });
      doc.end();
    }

    archive.finalize();

  } catch (err) { next(err) }
});

// ── POST /admin/question-sets/:id/reset ──────────────────────────────────────
router.post('/question-sets/:id/reset', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { confirmation } = req.body;

    if (confirmation !== 'RESET') {
      return res.status(400).json({ error: 'Missing or invalid confirmation. Must send { confirmation: "RESET" }' });
    }
    
    // 1. Verify export_status is COMPLETE
    const qsRes = await db.query(`SELECT status, export_status FROM question_sets WHERE id = $1`, [id]);
    if (qsRes.rows.length === 0) return res.status(404).json({ error: 'Question set not found' });
    
    const qs = qsRes.rows[0];
    if (qs.export_status !== 'COMPLETE') {
      return res.status(400).json({ error: 'Cannot reset assessment until export is COMPLETE' });
    }

    // 2. Delete physical media via internal proctoring route
    const proctoringUrl = process.env.PROCTORING_SERVICE_URL || 'http://localhost:7000';
    try {
      const resetRes = await fetch(`${proctoringUrl}/internal/assessments/${id}/media`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${process.env.INTERNAL_SERVICE_KEY || 'dev-service-key'}` }
      });
      
      if (!resetRes.ok) {
        const errorData = await resetRes.json();
        return res.status(500).json({ error: 'Failed to delete physical media', details: errorData });
      }
    } catch (e) {
      return res.status(500).json({ error: 'Failed to communicate with proctoring service for media deletion', details: e.message });
    }

    // 3. Transactional DB Cleanup
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      
      // Delete answers and teacher_reviews for all attempts in this assessment
      await client.query(`
        DELETE FROM answers WHERE attempt_id IN (
          SELECT id FROM attempts WHERE student_id IN (
            SELECT id FROM students WHERE question_set_id = $1
          )
        )
      `, [id]);
      
      await client.query(`
        DELETE FROM teacher_reviews WHERE attempt_id IN (
          SELECT id FROM attempts WHERE student_id IN (
            SELECT id FROM students WHERE question_set_id = $1
          )
        )
      `, [id]);
      
      // Delete attempts (cascades to grades)
      await client.query(`
        DELETE FROM attempts WHERE student_id IN (
          SELECT id FROM students WHERE question_set_id = $1
        )
      `, [id]);
      
      // Delete proctoring_sessions (cascades to proctoring_events, media, reviews, incidents)
      await client.query(`DELETE FROM proctoring_sessions WHERE assessment_id = $1`, [id]);
      
      // Delete students
      await client.query(`DELETE FROM students WHERE question_set_id = $1`, [id]);
      
      // Delete question_set (cascades to questions, test_cases)
      await client.query(`DELETE FROM question_sets WHERE id = $1`, [id]);
      
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    res.json({ success: true, message: 'Assessment and all associated data have been completely wiped.' });
  } catch (err) { next(err) }
});

// ── POST /admin/database/reset ──────────────────────────────────────────────
router.post('/database/reset', requireTeacherAuth, async (req, res, next) => {
  try {
    const { confirmation } = req.body;

    if (confirmation !== 'RESET_ALL') {
      return res.status(400).json({ error: 'Missing or invalid confirmation. Must send { confirmation: "RESET_ALL" }' });
    }

    // 1. Verify ALL question sets are ended or archived
    const checkRes = await db.query(`SELECT status FROM question_sets`);
    const allQuestionSets = checkRes.rows;
    
    if (allQuestionSets.length > 0) {
      const allEndedOrArchived = allQuestionSets.every(qs => qs.status === 'ended' || qs.status === 'archived');
      if (!allEndedOrArchived) {
        return res.status(400).json({ error: 'Cannot reset database because one or more question sets are active (draft or published).' });
      }
    }

    // 2. Delete ALL physical media via internal proctoring route globally
    const proctoringUrl = process.env.PROCTORING_SERVICE_URL || 'http://localhost:7000';
    try {
      const resetRes = await fetch(`${proctoringUrl}/internal/database/media`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${process.env.INTERNAL_SERVICE_KEY || 'dev-service-key'}` }
      });
      
      if (!resetRes.ok) {
        const errorData = await resetRes.json();
        return res.status(500).json({ error: 'Failed to delete global physical media', details: errorData });
      }
    } catch (e) {
      return res.status(500).json({ error: 'Failed to communicate with proctoring service for global media deletion', details: e.message });
    }

    // 3. Transactional GLOBAL DB Cleanup
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      
      // Perform a cascading global wipe of all core tracking tables
      // We truncate the root tables with CASCADE to wipe all child tables safely
      await client.query(`TRUNCATE TABLE proctoring_sessions CASCADE;`);
      await client.query(`TRUNCATE TABLE question_sets CASCADE;`);
      // truncate students just in case any were unassigned to a question_set
      await client.query(`TRUNCATE TABLE students CASCADE;`);
      
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    res.json({ success: true, message: 'Database has been completely wiped.' });
  } catch (err) { next(err) }
});

// ── GET /admin/question-sets/:id/students/:studentId/export ─────────────
router.get('/question-sets/:id/students/:studentId/export', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id, studentId } = req.params;

    const qsRes = await db.query(`SELECT status FROM question_sets WHERE id = $1`, [id]);
    if (qsRes.rows.length === 0) return res.status(404).json({ error: 'Question set not found' });
    
    const exportJson = await generateExportJson(id);
    if (!exportJson) return res.status(404).json({ error: 'Question set not found' });

    const studentData = exportJson.students.find(s => s.student.id === studentId);
    if (!studentData) return res.status(404).json({ error: 'Student not found in this assessment' });

    const studentLabel = studentData.student.roll_number || studentData.student.id.substring(0,8);
    
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename=student_${studentLabel}_export.zip`);

    const { ZipArchive } = require('archiver');
    const archive = new ZipArchive({ zlib: { level: 6 } });

    res.on('finish', () => console.log(`[export] Sent student export for ${studentLabel}`));
    archive.on('error', err => console.error(`[export] Student Archive error:`, err));

    archive.pipe(res);

    // 1. Generate and append PDF
    try {
      const proctoringDataToPass = exportJson.question_set.proctoring_enabled ? studentData.proctoring_session : null;
      const pdfBuffer = await generateStudentPdfBuffer(studentData.student, studentData.answers, exportJson.question_set.name, proctoringDataToPass);
      archive.append(pdfBuffer, { name: `${studentLabel}_answer_sheet.pdf` });
    } catch (e) {
      console.error(`[export] Error generating PDF for ${studentLabel}:`, e);
      archive.append('Error generating PDF', { name: 'pdf_generation_error.txt' });
    }

    // 2. Fetch and append Media Files (only if proctoring is enabled)
    if (exportJson.question_set.proctoring_enabled) {
      const pRes = await db.query(`SELECT id FROM proctoring_sessions WHERE student_id = $1 AND assessment_id = $2`, [studentId, id]);
      const proctoringUrl = process.env.PROCTORING_SERVICE_URL || 'http://localhost:7000';

      for (const session of pRes.rows) {
        const mediaRes = await db.query(`SELECT id, storage_key, media_type FROM proctoring_media WHERE proctoring_session_id = $1 AND status = 'VERIFIED'`, [session.id]);
        for (const media of mediaRes.rows) {
          try {
            const systemTeacherToken = jwt.sign({ email: 'system@krs.org', role: 'teacher' }, process.env.JWT_SECRET || 'change-me-in-production', { expiresIn: '1h' });
            const urlRes = await fetch(`${proctoringUrl}/api/v1/media/${media.id}/url`, {
              headers: { 'Authorization': `Bearer ${systemTeacherToken}` }
            });
            if (urlRes.ok) {
              const { downloadUrl } = await urlRes.json();
              let fullUrl = downloadUrl.startsWith('http') ? downloadUrl : `${proctoringUrl}${downloadUrl}`;
              
              // Robustness fix: If it's a local storage URL, bypass Cloudflare and route internally via docker network
              if (fullUrl.includes('/api/v1/media/local-download')) {
                const urlObj = new URL(fullUrl);
                fullUrl = `${proctoringUrl}/api/v1/media/local-download${urlObj.search}`;
              }
              const fileRes = await fetch(fullUrl);
              if (fileRes.ok) {
                const buffer = Buffer.from(await fileRes.arrayBuffer());
                archive.append(buffer, { name: `proctoring_evidence/${media.id}.jpg` });
              }
            }
          } catch (e) {
            console.error(`[export] Error streaming media ${media.id}:`, e.message);
          }
        }
      }
    }

    archive.finalize();
  } catch (err) { next(err) }
});

// ── DELETE /admin/question-sets/:id ──────────────────────────────────────────
router.delete('/question-sets/:id', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    
    // Check if question set exists
    const qsRes = await db.query(`SELECT status FROM question_sets WHERE id = $1`, [id]);
    if (qsRes.rows.length === 0) return res.status(404).json({ error: 'Question set not found' });
    
    // Safety check: Cannot delete if it has students or attempts
    const studentCheck = await db.query(`SELECT 1 FROM students WHERE question_set_id = $1 LIMIT 1`, [id]);
    if (studentCheck.rows.length > 0) {
      return res.status(400).json({ error: 'Cannot delete question set because it already has imported students. If you want to wipe it completely, you must end the exam and use the Wipe Assessment feature.' });
    }

    // Since there are no students, there are no attempts. We can safely delete the question set.
    await db.query(`DELETE FROM question_sets WHERE id = $1`, [id]);

    res.json({ success: true, message: 'Question set deleted successfully.' });
  } catch (err) { next(err) }
});

// ── GET /admin/question-sets/:id/questions ───────────────────────────────────
router.get('/question-sets/:id/questions', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params
    const result = await db.query(
      `SELECT * FROM questions WHERE question_set_id = $1 ORDER BY order_index ASC`,
      [id]
    )
    res.json({ questions: result.rows })
  } catch (err) { next(err) }
})

// ── POST /admin/question-sets/:id/questions ──────────────────────────────────
/**
 * Bulk-upload questions to a question set.
 *
 * Body: { questions: QuestionInput[] }
 *
 * QuestionInput (all types share base fields):
 *   type            — 'mcq' | 'output-prediction' | 'coding' | 'debug'
 *   prompt          — question text (required)
 *   marks           — integer (required)
 *   order_index     — display position
 *
 * MCQ adds:        options[], correct_answer
 * Output-pred adds: starter_code, correct_answer
 * Coding/Debug add: starter_code, evaluation.evaluation_type,
 *                   evaluation.evaluation_config_id, evaluation.evaluation_config_version
 *
 * Upload is transactional — all questions are inserted or none.
 * A published question set cannot be modified.
 */
router.post('/question-sets/:id/questions', requireTeacherAuth, async (req, res, next) => {
  const client = await db.pool.connect()
  try {
    const { id } = req.params
    const { questions } = req.body

    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'questions must be a non-empty array' })
    }

    // Check set exists and is not yet published (immutability)
    const setCheck = await client.query(
      `SELECT id, status FROM question_sets WHERE id = $1`, [id]
    )
    if (setCheck.rows.length === 0) return res.status(404).json({ error: 'Question set not found' })
    if (setCheck.rows[0].status === 'published') {
      return res.status(409).json({ error: 'Cannot modify a published question set. Create a new version instead.' })
    }

    // Validate every question before touching the DB
    const VALID_TYPES = ['mcq', 'output-prediction', 'coding', 'debug', 'subjective']
    const VALID_EVAL_TYPES = ['compiler_tests', 'exact_match', 'normalised_match']

    const errors = []
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]
      const idx = q.order_index ?? i

      if (!VALID_TYPES.includes(q.type)) {
        errors.push(`[${idx}] invalid type '${q.type}'`)
      }
      if (!q.prompt || typeof q.prompt !== 'string') {
        errors.push(`[${idx}] prompt is required`)
      }
      if (typeof q.marks !== 'number' || q.marks < 0) {
        errors.push(`[${idx}] marks must be a non-negative number`)
      }
      if (q.type === 'mcq') {
        if (!Array.isArray(q.options) || q.options.length < 2) {
          errors.push(`[${idx}] MCQ requires at least 2 options`)
        }
        if (!q.correct_answer) {
          errors.push(`[${idx}] MCQ requires correct_answer`)
        }
      }
      if (q.type === 'output-prediction' && !q.correct_answer) {
        errors.push(`[${idx}] output-prediction requires correct_answer`)
      }
      if (q.type === 'coding' || q.type === 'debug') {
        const ev = q.evaluation || {}
        if (!ev.evaluation_type || !VALID_EVAL_TYPES.includes(ev.evaluation_type)) {
          errors.push(`[${idx}] coding/debug requires evaluation.evaluation_type (${VALID_EVAL_TYPES.join('|')})`)
        }
        if (!ev.evaluation_config_id) {
          errors.push(`[${idx}] coding/debug requires evaluation.evaluation_config_id`)
        }
      }
    }

    if (errors.length > 0) {
      return res.status(422).json({
        error: 'Question validation failed',
        details: errors
      })
    }

    // Transactional bulk insert
    await client.query('BEGIN')

    // Clear existing questions for this set (replacement upload semantics)
    await client.query(`DELETE FROM questions WHERE question_set_id = $1`, [id])

    const inserted = []
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]
      const ev = q.evaluation || {}
      const result = await client.query(
        `INSERT INTO questions (
           question_set_id, type, prompt, options, starter_code, correct_answer, marks,
           evaluation_type, evaluation_config_id, evaluation_config_version, order_index
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING *`,
        [
          id,
          q.type,
          q.prompt,
          q.options || null,
          q.starter_code || null,
          q.correct_answer || null,
          q.marks,
          ev.evaluation_type || null,
          ev.evaluation_config_id || null,
          ev.evaluation_config_version || null,
          q.order_index ?? i,
        ]
      )
      inserted.push(result.rows[0])
    }

    await client.query('COMMIT')

    res.status(201).json({
      message: `${inserted.length} question(s) uploaded successfully`,
      questions: inserted
    })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    next(err)
  } finally {
    client.release()
  }
})

// ── GET /admin/sessions/:sessionId ──────────────────────────────────────────
router.get('/sessions/:sessionId', requireTeacherAuth, async (req, res, next) => {
  try {
    const { sessionId } = req.params

    const sessionResult = await db.query(
      `SELECT * FROM proctoring_sessions WHERE id = $1`,
      [sessionId]
    )
    if (sessionResult.rows.length === 0) {
      return res.status(404).json({ error: 'Proctoring session not found' })
    }
    const session = sessionResult.rows[0]

    const studentResult = await db.query(
      `SELECT name, access_code, slot_id FROM students WHERE id = $1`,
      [session.student_id]
    )
    const student = studentResult.rows[0] || { name: 'Unknown Candidate', access_code: '—', slot_id: null }

    const eventsResult = await db.query(
      `SELECT id, type, client_timestamp, server_timestamp, duration_ms, metadata, sequence_number
       FROM proctoring_events
       WHERE proctoring_session_id = $1
       ORDER BY client_timestamp ASC`,
      [sessionId]
    )

    const mediaResult = await db.query(
      `SELECT id, event_id, media_type, status, storage_key, captured_at
       FROM proctoring_media
       WHERE proctoring_session_id = $1
       ORDER BY captured_at ASC`,
      [sessionId]
    )

    const reviewsResult = await db.query(
      `SELECT id, decision, comment, reviewed_at
       FROM proctoring_session_reviews
       WHERE proctoring_session_id = $1
       ORDER BY reviewed_at DESC`,
      [sessionId]
    )

    res.json({
      session,
      student,
      events: eventsResult.rows,
      media: mediaResult.rows,
      reviews: reviewsResult.rows
    })
  } catch (err) { next(err) }
})

// ── POST /admin/sessions/:sessionId/review ───────────────────────────────────
router.post('/sessions/:sessionId/review', requireTeacherAuth, async (req, res, next) => {
  try {
    const { sessionId } = req.params
    const { decision, comment } = req.body

    if (!decision || !['VALID', 'SUSPICIOUS', 'VIOLATION'].includes(decision)) {
      return res.status(400).json({ error: 'decision is required and must be VALID, SUSPICIOUS, or VIOLATION' })
    }

    // Verify session exists
    const check = await db.query(
      `SELECT id FROM proctoring_sessions WHERE id = $1`, [sessionId]
    )
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Proctoring session not found' })
    }

    const teacherId = req.teacher.email

    // Insert review verdict
    const result = await db.query(
      `INSERT INTO proctoring_session_reviews (proctoring_session_id, teacher_id, decision, comment)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [sessionId, teacherId, decision, comment || null]
    )

    // Update risk level/status on the session for quick caching
    let riskLevel = 'LOW'
    if (decision === 'SUSPICIOUS') riskLevel = 'MEDIUM'
    if (decision === 'VIOLATION') riskLevel = 'HIGH'
    await db.query(
      `UPDATE proctoring_sessions
       SET risk_level = $1, status = 'REVIEWED', updated_at = now()
       WHERE id = $2`,
      [riskLevel, sessionId]
    )

    res.status(201).json({ review: result.rows[0] })
  } catch (err) { next(err) }
})

// ── GET /admin/submissions ───────────────────────────────────────────────────
router.get('/submissions', requireTeacherAuth, async (req, res, next) => {
  try {
    const { roll_number, kiit_email } = req.query
    if (!roll_number && !kiit_email) {
      return res.status(400).json({ error: 'Provide roll_number or kiit_email' })
    }

    let query = `
      SELECT a.id as attempt_id, a.start_time, a.submitted_at, s.name, s.roll_number, s.kiit_email 
      FROM attempts a
      JOIN students s ON s.id = a.student_id
      WHERE a.submitted_at IS NOT NULL
    `
    const params = []
    if (roll_number) {
      params.push(roll_number)
      query += ` AND s.roll_number = $${params.length}`
    } else if (kiit_email) {
      params.push(kiit_email)
      query += ` AND s.kiit_email = $${params.length}`
    }
    
    query += ` ORDER BY a.submitted_at DESC`

    const result = await db.query(query, params)
    res.json({ submissions: result.rows })
  } catch (err) { next(err) }
})

// ── GET /admin/attempts/:id/submission ───────────────────────────────────────
router.get('/attempts/:id/submission', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params
    // Get attempt and student info
    const attemptRes = await db.query(`
      SELECT a.id, a.start_time, a.submitted_at, s.name, s.roll_number, s.kiit_email
      FROM attempts a JOIN students s ON s.id = a.student_id
      WHERE a.id = $1
    `, [id])
    if (attemptRes.rows.length === 0) return res.status(404).json({ error: 'Attempt not found' })

    // Get answers and questions
    const answersRes = await db.query(`
      SELECT ans.id as answer_id, ans.question_id, ans.answer_text, 
             q.prompt, q.type, q.marks, q.correct_answer,
             g.teacher_score, g.teacher_comment
      FROM answers ans
      JOIN questions q ON q.id = ans.question_id
      LEFT JOIN grades g ON g.attempt_id = ans.attempt_id AND g.question_id = ans.question_id
      WHERE ans.attempt_id = $1
    `, [id])

    res.json({
      attempt: attemptRes.rows[0],
      answers: answersRes.rows
    })
  } catch (err) { next(err) }
})

// ── GET /admin/attempts/:id/pdf ──────────────────────────────────────────────
router.get('/attempts/:id/pdf', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Get attempt and student info
    const attemptRes = await db.query(`
      SELECT a.id, a.start_time, a.submitted_at, s.name, s.roll_number, s.kiit_email
      FROM attempts a JOIN students s ON s.id = a.student_id
      WHERE a.id = $1
    `, [id]);
    
    if (attemptRes.rows.length === 0) return res.status(404).json({ error: 'Attempt not found' });
    const attempt = attemptRes.rows[0];

    // Get answers and questions
    const answersRes = await db.query(`
      SELECT ans.id as answer_id, ans.question_id, ans.answer_text, 
             q.prompt, q.type, q.marks, q.correct_answer, q.order_index,
             g.teacher_score, g.auto_score, g.teacher_comment
      FROM answers ans
      JOIN questions q ON q.id = ans.question_id
      LEFT JOIN grades g ON g.attempt_id = ans.attempt_id AND g.question_id = ans.question_id
      WHERE ans.attempt_id = $1
      ORDER BY q.order_index ASC
    `, [id]);
    
    const answers = answersRes.rows;

    const proctoringRes = await db.query(`SELECT attempt_id, risk_score, tab_switch_count, fullscreen_exit_count, window_blur_count, copy_count, paste_count, camera_interruptions, screen_interruptions FROM proctoring_sessions WHERE attempt_id = $1`, [id]);
    const proctoringSession = proctoringRes.rows.length > 0 ? proctoringRes.rows[0] : null;

    const pdfBuffer = await generateStudentPdfBuffer(attempt, answers, 'Student Submission Report', proctoringSession);
    
    // Set headers
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=submission_${attempt.roll_number || 'unknown'}_${id.substring(0,8)}.pdf`);
    
    res.send(pdfBuffer);

  } catch (err) { next(err) }
});

// ── POST /admin/attempts/:id/grades ──────────────────────────────────────────
router.post('/attempts/:id/grades', requireTeacherAuth, async (req, res, next) => {
  try {
    const { id } = req.params
    const { questionId, score, comment } = req.body
    
    if (!questionId || score === undefined) {
      return res.status(400).json({ error: 'questionId and score are required' })
    }

    // Get max score for validation
    const questionRes = await db.query('SELECT marks FROM questions WHERE id = $1', [questionId])
    const maxScore = questionRes.rows.length > 0 ? questionRes.rows[0].marks : 10

    await db.query(`
      INSERT INTO grades (attempt_id, question_id, teacher_score, max_score, teacher_comment, status, evaluated_at)
      VALUES ($1, $2, $3, $4, $5, 'GRADED', now())
      ON CONFLICT (attempt_id, question_id) DO UPDATE SET
        teacher_score = EXCLUDED.teacher_score,
        teacher_comment = EXCLUDED.teacher_comment,
        status = 'GRADED',
        evaluated_at = now()
    `, [id, questionId, score, maxScore, comment || null])

    res.json({ success: true })
  } catch (err) { next(err) }
})

module.exports = router
