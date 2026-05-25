const nodemailer = require('nodemailer');

let transporter = null;
let configured = false;

if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: parseInt(process.env.SMTP_PORT || '587', 10) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    }
  });
  configured = true;
} else {
  console.warn('  SMTP not configured (SMTP_USER / SMTP_PASS empty).');
  console.warn('  OTP emails will be printed to this console instead of being sent.');
  console.warn('  To enable real emails: set SMTP_USER and SMTP_PASS in backend/.env (see README).');
}

async function sendOtpEmail(toEmail, otp, expiresMinutes) {
  const subject = 'City Library — your one-time password';
  const text = `Your one-time password is: ${otp}\n\nIt expires in ${expiresMinutes} minutes. If you did not request this, you can ignore this email.\n\n— City Library`;
  const html = `
    <div style="font-family: Segoe UI, system-ui, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e3e8f0; border-radius: 10px;">
      <h2 style="color: #2b4a8b; margin: 0 0 16px;">City Library</h2>
      <p>You requested a password reset. Use this one-time password to continue:</p>
      <div style="font-size: 32px; font-weight: 700; letter-spacing: 8px; text-align: center; padding: 18px; background: #eaf0fb; color: #2b4a8b; border-radius: 8px; margin: 18px 0;">
        ${otp}
      </div>
      <p style="color: #6b7689; font-size: 13px;">This code expires in ${expiresMinutes} minutes. If you didn't request it, ignore this email.</p>
    </div>
  `;

  if (!configured) {
    console.log('\n  ==== OTP EMAIL (would be sent to ' + toEmail + ') ====');
    console.log('  OTP: ' + otp);
    console.log('  Expires in ' + expiresMinutes + ' minutes.');
    console.log('  ===================================================\n');
    return { delivered: false, devOtp: otp };
  }

  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: toEmail,
    subject,
    text,
    html
  });
  return { delivered: true };
}

module.exports = { sendOtpEmail, configured };
