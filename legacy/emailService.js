/**
 * @module emailService
 * @description Servicio de correos transaccionales vía Gmail SMTP (Contraseña de Aplicación)
 * para SV Contabilidades: bienvenida con datos de acceso (sin contraseñas en texto plano),
 * confirmación de Plan Inteligente y alertas internas al equipo.
 */

let nodemailer = null;
try {
    nodemailer = require('nodemailer');
} catch (_) {
    nodemailer = null;
}

const DEFAULT_SMTP_USER = 'sv.contabilidades2026@gmail.com';
const DEFAULT_PORTAL_URL = 'https://sv-contabilidades.onrender.com';

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatClp(amount) {
    const num = Math.round(Number(amount) || 0);
    return `$${num.toLocaleString('es-CL')}`;
}

function getEmailConfig(env = process.env) {
    const user = String(env.SMTP_USER || DEFAULT_SMTP_USER).trim();
    const pass = String(env.SMTP_PASS || '').replace(/\s+/g, '').trim();
    const portalBaseUrl = String(env.PORTAL_BASE_URL || DEFAULT_PORTAL_URL).replace(/\/+$/, '');
    return {
        user,
        pass,
        from: `SV Contabilidades <${user}>`,
        portalBaseUrl,
        configured: Boolean(user && pass)
    };
}

let cachedTransporter = null;
let cachedTransporterKey = '';

function getTransporter(env = process.env) {
    const cfg = getEmailConfig(env);
    if (!cfg.configured || !nodemailer) return null;
    const key = `${cfg.user}:${cfg.pass.length}`;
    if (cachedTransporter && cachedTransporterKey === key) {
        return cachedTransporter;
    }
    cachedTransporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: cfg.user,
            pass: cfg.pass
        }
    });
    cachedTransporterKey = key;
    return cachedTransporter;
}

function buildWelcomeEmailHtml({
    razonSocial = 'Tu Empresa',
    rut = '-',
    regimen = 'Por definir',
    email = '',
    metodoAcceso = 'Correo y contraseña / Cuenta Google',
    portalUrl = `${DEFAULT_PORTAL_URL}/login.html`
} = {}) {
    const safeName = escapeHtml(razonSocial);
    const safeRut = escapeHtml(rut);
    const safeRegimen = escapeHtml(regimen);
    const safeEmail = escapeHtml(email);
    const safeMethod = escapeHtml(metodoAcceso);
    const safeUrl = escapeHtml(portalUrl);

    return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
<body style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
    <div style="background:linear-gradient(135deg,#4c1d95 0%,#7c3aed 65%,#9c02ba 100%);padding:26px 28px;color:#ffffff;">
      <div style="font-size:20px;font-weight:800;margin:0 0 6px 0;">SV<span style="color:#e9d5ff;">Contabilidades</span></div>
      <p style="margin:0;font-size:13px;color:#f3e8ff;">Portal Cliente · Gestión Contable, Tributaria y Laboral en Chile</p>
    </div>
    <div style="padding:26px 28px;font-size:14.5px;line-height:1.65;color:#334155;">
      <h1 style="margin:0 0 12px 0;font-size:20px;color:#0f172a;">¡Hola, ${safeName}!</h1>
      <p style="margin:0 0 14px 0;">Tu registro en <strong>SV Contabilidades</strong> se completó con éxito. Ya puedes ingresar a tu Portal Cliente privado para revisar tus declaraciones, documentos, conciliación bancaria, liquidaciones y herramientas en tiempo real.</p>
      <div style="background:#faf5ff;border:1px solid #e9d5ff;border-radius:12px;padding:16px 18px;margin:18px 0;">
        <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#6d28d9;margin-bottom:8px;">Tus datos de acceso al portal</div>
        <table style="width:100%;border-collapse:collapse;font-size:13.5px;">
          <tr><td style="padding:4px 0;color:#64748b;width:42%;">Empresa / Razón Social</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safeName}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;">RUT</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safeRut}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;">Régimen Tributario</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safeRegimen}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;">Correo de acceso</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safeEmail}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;">Método de ingreso</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safeMethod}</td></tr>
        </table>
      </div>
      <div style="text-align:center;margin:22px 0;">
        <a href="${safeUrl}" style="display:inline-block;background:#9c02ba;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px;">Ingresar a mi Portal Cliente</a>
      </div>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 18px;margin:18px 0;">
        <div style="font-size:13.5px;font-weight:700;color:#0f172a;margin-bottom:8px;">Tus primeros 3 pasos recomendados</div>
        <ol style="margin:0;padding-left:18px;font-size:13px;color:#475569;">
          <li style="margin-bottom:5px;"><strong>Sube tu Carpeta Tributaria</strong> en <em>Documentos</em> para habilitar tu operación mensual.</li>
          <li style="margin-bottom:5px;"><strong>Configura tu Plan Inteligente</strong> desde el ícono de usuario en la esquina superior derecha.</li>
          <li><strong>Explora Herramientas y Guía</strong> o consulta al <em>Asistente SV</em> sobre el estado de tu cuenta.</li>
        </ol>
      </div>
      <div style="font-size:12px;color:#64748b;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 14px;">
        <strong>Seguridad:</strong> Por tu protección nunca enviamos contraseñas por correo. Si olvidaste tu clave, puedes restablecerla directamente desde la pantalla de inicio de sesión.
      </div>
      <p style="margin:18px 0 0 0;">Un saludo cordial,<br /><strong>El equipo de SV Contabilidades</strong></p>
    </div>
    <div style="background:#0f172a;color:#cbd5e1;padding:18px 24px;font-size:12px;text-align:center;">
      <div><strong>SV Contabilidades</strong> · Gestión contable y tributaria en Chile</div>
      <div style="margin-top:4px;">sv.contabilidades2026@gmail.com · WhatsApp +56 9 4961 7530</div>
    </div>
  </div>
</body>
</html>`;
}

function buildPlanConfirmationEmailHtml({
    razonSocial = 'Tu Empresa',
    rut = '-',
    planContratado = 'Plan Inteligente',
    montoMensualCLP = 0,
    diaCobro = 5,
    portalUrl = `${DEFAULT_PORTAL_URL}/cliente.html`
} = {}) {
    const safeName = escapeHtml(razonSocial);
    const safeRut = escapeHtml(rut);
    const safePlan = escapeHtml(planContratado);
    const safeMonto = escapeHtml(formatClp(montoMensualCLP));
    const safeDia = escapeHtml(String(diaCobro || 5));
    const safeUrl = escapeHtml(portalUrl);

    return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /></head>
<body style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
    <div style="background:linear-gradient(135deg,#4c1d95 0%,#7c3aed 65%,#9c02ba 100%);padding:24px 28px;color:#ffffff;">
      <div style="font-size:20px;font-weight:800;margin:0 0 6px 0;">SV<span style="color:#e9d5ff;">Contabilidades</span></div>
      <p style="margin:0;font-size:13px;color:#f3e8ff;">Confirmación de Plan Inteligente</p>
    </div>
    <div style="padding:26px 28px;font-size:14.5px;line-height:1.65;color:#334155;">
      <h1 style="margin:0 0 12px 0;font-size:20px;color:#0f172a;">¡Gracias por confirmar tu plan, ${safeName}!</h1>
      <p style="margin:0 0 14px 0;">Recibimos tu selección de <strong>Plan Inteligente</strong> y la aceptación de nuestras políticas de servicio. Nuestro equipo revisará tu cuenta para completar la activación.</p>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px 18px;margin:18px 0;">
        <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#15803d;margin-bottom:8px;">Resumen del plan seleccionado</div>
        <table style="width:100%;border-collapse:collapse;font-size:13.5px;">
          <tr><td style="padding:4px 0;color:#64748b;width:42%;">Empresa / RUT</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safeName} (${safeRut})</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;">Plan seleccionado</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safePlan}</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;">Valor mensual</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">${safeMonto} / mes</td></tr>
          <tr><td style="padding:4px 0;color:#64748b;">Día de pago elegido</td><td style="padding:4px 0;color:#0f172a;font-weight:600;">Día ${safeDia} de cada mes</td></tr>
        </table>
      </div>
      <div style="text-align:center;margin:22px 0;">
        <a href="${safeUrl}" style="display:inline-block;background:#9c02ba;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px;">Ver mi cuenta y datos de pago</a>
      </div>
      <p style="margin:18px 0 0 0;">Un saludo cordial,<br /><strong>El equipo de SV Contabilidades</strong></p>
    </div>
    <div style="background:#0f172a;color:#cbd5e1;padding:18px 24px;font-size:12px;text-align:center;">
      <div><strong>SV Contabilidades</strong> · Gestión contable y tributaria en Chile</div>
      <div style="margin-top:4px;">sv.contabilidades2026@gmail.com · WhatsApp +56 9 4961 7530</div>
    </div>
  </div>
</body>
</html>`;
}

function buildAdminAlertEmailHtml({
    evento = 'Nuevo registro',
    razonSocial = 'Cliente',
    rut = '-',
    email = '-',
    regimen = '-',
    detalle = ''
} = {}) {
    return `<!DOCTYPE html>
<html lang="es"><body style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;padding:16px;">
  <h2 style="color:#6d28d9;margin:0 0 12px 0;">[SV Contabilidades] ${escapeHtml(evento)}</h2>
  <p style="margin:4px 0;"><strong>Razón Social:</strong> ${escapeHtml(razonSocial)}</p>
  <p style="margin:4px 0;"><strong>RUT:</strong> ${escapeHtml(rut)}</p>
  <p style="margin:4px 0;"><strong>Correo:</strong> ${escapeHtml(email)}</p>
  <p style="margin:4px 0;"><strong>Régimen:</strong> ${escapeHtml(regimen)}</p>
  ${detalle ? `<p style="margin:10px 0 0 0;padding:10px;background:#f8fafc;border-left:3px solid #7c3aed;">${escapeHtml(detalle)}</p>` : ''}
</body></html>`;
}

async function sendMailSafe({ to, subject, html, text }, { env = process.env, transporter = null } = {}) {
    const cfg = getEmailConfig(env);
    if (!to || !String(to).includes('@')) {
        return { sent: false, skipped: true, reason: 'invalid_recipient' };
    }
    const activeTransporter = transporter || getTransporter(env);
    if (!activeTransporter) {
        return { sent: false, skipped: true, reason: 'smtp_not_configured' };
    }
    try {
        const info = await activeTransporter.sendMail({
            from: cfg.from,
            to: String(to).trim(),
            subject,
            html,
            text
        });
        return { sent: true, messageId: info && info.messageId ? info.messageId : 'ok' };
    } catch (error) {
        return { sent: false, error: error && error.code ? String(error.code) : 'smtp_send_failed' };
    }
}

async function sendWelcomeEmail(data = {}, opts = {}) {
    const cfg = getEmailConfig(opts.env);
    const portalUrl = data.portalUrl || `${cfg.portalBaseUrl}/login.html`;
    const html = buildWelcomeEmailHtml({ ...data, portalUrl });
    const text = `¡Bienvenido(a) a SV Contabilidades, ${data.razonSocial || 'Cliente'}!\n\nRUT: ${data.rut || '-'}\nCorreo de acceso: ${data.email || ''}\nPortal Cliente: ${portalUrl}\n\nPor tu seguridad nunca enviamos contraseñas por correo.\n\nUn saludo cordial,\nEl equipo de SV Contabilidades`;
    return sendMailSafe({
        to: data.email,
        subject: '¡Bienvenido(a) a SV Contabilidades! Tus datos de acceso al Portal Cliente',
        html,
        text
    }, opts);
}

async function sendPlanConfirmationEmail(data = {}, opts = {}) {
    const cfg = getEmailConfig(opts.env);
    const portalUrl = data.portalUrl || `${cfg.portalBaseUrl}/cliente.html`;
    const html = buildPlanConfirmationEmailHtml({ ...data, portalUrl });
    const text = `Confirmación de Plan Inteligente - SV Contabilidades\n\nEmpresa: ${data.razonSocial || '-'} (${data.rut || '-'})\nPlan: ${data.planContratado || '-'}\nValor mensual: ${formatClp(data.montoMensualCLP)}\nDía de pago: ${data.diaCobro || 5}\nPortal Cliente: ${portalUrl}\n\nEl equipo de SV Contabilidades`;
    return sendMailSafe({
        to: data.email,
        subject: `Confirmación de tu Plan Inteligente — SV Contabilidades`,
        html,
        text
    }, opts);
}

async function sendAdminNewClientAlert(data = {}, opts = {}) {
    const cfg = getEmailConfig(opts.env);
    const html = buildAdminAlertEmailHtml(data);
    const text = `${data.evento || 'Nuevo cliente'} - ${data.razonSocial || '-'} (${data.rut || '-'}) - ${data.email || '-'}\n${data.detalle || ''}`;
    return sendMailSafe({
        to: cfg.user,
        subject: `[SV Contabilidades] ${data.evento || 'Actividad de cliente'}: ${data.razonSocial || data.rut || 'Nuevo cliente'}`,
        html,
        text
    }, opts);
}

module.exports = {
    getEmailConfig,
    buildWelcomeEmailHtml,
    buildPlanConfirmationEmailHtml,
    buildAdminAlertEmailHtml,
    sendWelcomeEmail,
    sendPlanConfirmationEmail,
    sendAdminNewClientAlert
};
