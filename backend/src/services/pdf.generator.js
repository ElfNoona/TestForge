const PDFDocument = require('pdfkit');

/**
 * Generates a PDF buffer containing the student's answer sheet.
 * @param {Object} studentData - The student object (e.g. { id, name, roll_number })
 * @param {Array} answers - The array of answers for this student, extracted from the exam JSON.
 * @returns {Promise<Buffer>}
 */
function generateStudentPdfBuffer(studentData, answers, questionSetName) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const chunks = [];

      doc.on('data', chunk => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', err => reject(err));

      // Title & Header
      doc.fontSize(20).text('Student Submission Report', { align: 'center' });
      doc.moveDown();
      
      doc.fontSize(12).text(`Name: ${studentData.name || 'Unknown'}`);
      doc.text(`Roll Number: ${studentData.roll_number || 'N/A'}`);
      if (studentData.kiit_email) doc.text(`Email: ${studentData.kiit_email}`);
      doc.text(`Attempt ID: ${studentData.attempt_id || studentData.id || 'N/A'}`);
      if (studentData.start_time) doc.text(`Started At: ${new Date(studentData.start_time).toLocaleString()}`);
      if (studentData.submitted_at) doc.text(`Submitted At: ${new Date(studentData.submitted_at).toLocaleString()}`);
      
      doc.moveDown();
      doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
      doc.moveDown();

      if (!answers || answers.length === 0) {
        doc.fontSize(12).font('Helvetica-Oblique').text('No answers submitted for this assessment.');
      } else {
        answers.forEach((ans) => {
          doc.fontSize(14).font('Helvetica-Bold').text(`Q: ${ans.prompt || 'Question text missing'}`);
          doc.fontSize(10).font('Helvetica').text(`Type: ${ans.type || 'Unknown'} | Max Marks: ${ans.marks || '-'}`);
          doc.moveDown(0.5);
          
          doc.fontSize(12).font('Helvetica-Bold').text('Student Answer:');
          doc.font('Helvetica').text(ans.answer_text || 'No answer provided');
          doc.moveDown(0.5);

          if (ans.correct_answer) {
            doc.font('Helvetica-Bold').text('Correct Answer:');
            doc.font('Helvetica').text(ans.correct_answer);
            doc.moveDown(0.5);
          }

          doc.moveDown();
          doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
          doc.moveDown();
        });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generateStudentPdfBuffer
};
