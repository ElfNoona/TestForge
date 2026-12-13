require('dotenv').config();
const xlsx = require('xlsx');
const nodemailer = require('nodemailer');

// Configuration
const EXCEL_FILE_PATH = '../Combined_Student_Data_with_Codes (1).xlsx';
const SENDER_EMAIL = 'senivishal907@gmail.com';
const TARGET_ROLL_NUMBER = '24051215'; // Test roll number as requested
const PLATFORM_URL = 'https://exam.kiitroboticsociety.in';

// Make sure the app password is set
if (!process.env.GMAIL_APP_PASSWORD) {
  console.error("❌ ERROR: GMAIL_APP_PASSWORD environment variable is not set.");
  console.error("Please set it before running the script (e.g., $env:GMAIL_APP_PASSWORD='your-app-password')");
  process.exit(1);
}

// Set up Nodemailer transporter using Gmail
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: SENDER_EMAIL,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});

async function main() {
  console.log(`Loading Excel file from ${EXCEL_FILE_PATH}...`);
  const wb = xlsx.readFile(EXCEL_FILE_PATH);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const students = xlsx.utils.sheet_to_json(sheet);
  
  console.log(`Found ${students.length} total students in the file. Starting bulk email dispatch...\n`);

  let successCount = 0;
  let failureCount = 0;

  for (let i = 0; i < students.length; i++) {
    const student = students[i];
    
    // Skip if roll number is missing
    if (!student.roll_number) continue;

    const emailAddress = `${student.roll_number}@kiit.ac.in`;
    const name = student.name;
    const accessCode = student.access_code;

    const mailOptions = {
      from: `"KIIT Recruitment System" <${SENDER_EMAIL}>`,
      to: emailAddress,
      subject: 'Your KRS Exam Access Details',
      text: `Hello ${name},

Your assessment is ready. Please use the following details to access your exam:

Link: ${PLATFORM_URL}
Access Code: ${accessCode}

Best regards,
KIIT Recruitment System`
    };

    try {
      console.log(`[${i + 1}/${students.length}] Sending to ${emailAddress}...`);
      await transporter.sendMail(mailOptions);
      successCount++;
    } catch (error) {
      console.error(`❌ Failed to send to ${emailAddress}:`, error.message);
      failureCount++;
    }

    // Wait 2 seconds before sending the next one to avoid rate limits
    if (i < students.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }

  console.log(`\n🎉 Bulk email dispatch complete!`);
  console.log(`✅ Successful: ${successCount}`);
  console.log(`❌ Failed: ${failureCount}`);
}

main();
