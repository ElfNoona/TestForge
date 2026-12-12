const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://examuser:changeme@postgres:5432/examplatform'
});

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    
    // 1. Create Question Set
    const qsRes = await client.query(`
      INSERT INTO question_sets (name, version, status) 
      VALUES ('Test Platform Exam', 1, 'published') 
      RETURNING id
    `);
    const qsId = qsRes.rows[0].id;

    // 2. Add Questions
    await client.query(`
      INSERT INTO questions (question_set_id, type, order_index, prompt, options) VALUES
      ($1, 'mcq', 0, 'Which of the following is correct in Dart?', '{"String? name;", "String name = null;", "nullable name;"}'),
      ($1, 'coding', 1, 'Write a Dart function to sum a list of integers.', null)
    `, [qsId]);

    // 3. Add Student
    await client.query(`
      INSERT INTO students (name, access_code, question_set_id) 
      VALUES ('Test Candidate', 'TEST-2026', $1)
    `, [qsId]);

    await client.query('COMMIT');
    console.log('✅ Seed successful!\\n');
    console.log('--- TEST CREDENTIALS ---');
    console.log('Teacher Access Code: TEACHER-2026');
    console.log('Candidate Access Code: TEST-2026');
    console.log('------------------------');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Seed failed:', err);
  } finally {
    client.release();
    pool.end();
  }
}

seed();
