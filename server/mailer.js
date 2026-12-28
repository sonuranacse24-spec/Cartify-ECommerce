const nodemailer = require('nodemailer');

function hasSmtpConfig() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function isDemoOtpEnabled() {
  // Enabled automatically when SMTP is not configured, or when DEMO_OTP="true"
  if (process.env.DEMO_OTP === 'false' && hasSmtpConfig()) return false;
  return !hasSmtpConfig() || process.env.DEMO_OTP === 'true';
}

async function sendAdminOtpEmail(toEmail, otpCode) {
  if (hasSmtpConfig()) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || 'false') === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    const from = process.env.SMTP_FROM || `"SoraShilp Security" <${process.env.SMTP_USER}>`;
    await transporter.sendMail({
      from,
      to: toEmail,
      subject: `Your SoraShilp Admin Verification OTP: ${otpCode}`,
      html: `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; background: #FAF8F5; border: 1px solid #E7E5E4; border-radius: 16px;">
          <h2 style="color: #1C1917; margin: 0 0 12px;">SoraShilp Admin Login Verification</h2>
          <p style="color: #57534E; font-size: 14px; line-height: 1.6;">
            Use the one-time verification code below to finish signing into the SoraShilp Admin Console. This code expires in <strong>5 minutes</strong>.
          </p>
          <div style="margin: 22px 0; padding: 18px; text-align: center; background: #1C1917; color: #F59E0B; border-radius: 12px; font-size: 30px; letter-spacing: 8px; font-weight: 700;">
            ${otpCode}
          </div>
          <p style="color: #78716C; font-size: 12px;">If you did not request this login, please change your administrator password immediately.</p>
        </div>
      `,
    });

    console.log(`[SoraShilp OTP] Email delivered via SMTP to ${toEmail}`);
    return { deliveryMode: 'smtp', demoOtp: isDemoOtpEnabled() ? otpCode : undefined };
  }

  console.log(`\n========================================`);
  console.log(`[SoraShilp OTP] Admin: ${toEmail}`);
  console.log(`[SoraShilp OTP] Code : ${otpCode} (valid 5 min)`);
  console.log(`[SoraShilp OTP] Configure SMTP_HOST/SMTP_USER/SMTP_PASS for email delivery.`);
  console.log(`========================================\n`);

  return { deliveryMode: 'demo', demoOtp: otpCode };
}

module.exports = {
  hasSmtpConfig,
  isDemoOtpEnabled,
  sendAdminOtpEmail,
};
