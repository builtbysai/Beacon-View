// The one layout of every Beacon View email, "The Statement": one large sentence on a tinted block with its one action,
// and the details below. The only image is the product's own logo, the same file for everyone, so opening an email says
// nothing about who opened it. All text is escaped here.
export type Statement = {
  tone: 'alert' | 'go' | 'warn';
  subject: string;
  /** The line an inbox shows after the subject. */
  preview: string;
  title: string;
  details: string[];
  note: string;
  /** Left out only where there is nothing to open. */
  action?: { label: string; url: string };
  /** The site, for the logo. */
  origin: string;
  second?: { label: string; url: string; why: string };
  footer: string;
};

export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        character
      ]!,
  );

function safe(url: string) {
  const parsed = new URL(url);
  if (
    !['https:', 'http:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password
  )
    throw new Error('Invalid email link');
  return parsed;
}

const TONE = { alert: '#ffe0d8', go: '#dde8ff', warn: '#fff0c4' };
const FONT = "Inter,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
// Outlook on Windows ignores a link's padding; these stand in for it there and are nothing anywhere else.
const outlook = (html: string) => `<!--[if mso]>${html}<![endif]-->`;

export function statementMail(mail: Statement) {
  const e = escapeHtml;
  const action = mail.action && {
    ...mail.action,
    url: safe(mail.action.url).href,
  };
  const second = mail.second && {
    ...mail.second,
    url: safe(mail.second.url).href,
  };
  const text = [
    mail.title,
    mail.details.join('\n'),
    mail.note,
    action && `${action.label}:\n${action.url}`,
    second && `${second.label}:\n${second.url}\n${second.why}`,
    `Beacon View\n${mail.footer}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const button =
    action &&
    `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td class="button" bgcolor="#2563eb" style="border-radius:10px;background:#2563eb"><a class="on" href="${e(action.url)}" style="display:inline-block;padding:15px 26px;color:#ffffff;font-size:16px;line-height:1.3;font-weight:bold;text-decoration:none">${outlook('<i style="mso-font-width:200%;mso-text-raise:22pt">&nbsp;</i>')}<span style="mso-text-raise:11pt">${e(action.label)}</span>${outlook('<i style="mso-font-width:200%">&nbsp;</i>')}</a></td></tr></table>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${e(mail.subject)}</title>
<style>:root{color-scheme:light dark}
@media(prefers-color-scheme:dark){.page{background:#09090b!important;color:#fafafa!important}.alert{background:#3a1e19!important}.go{background:#172544!important}.warn{background:#392f14!important}.ink{color:#fafafa!important}.soft{color:#a1a1aa!important}.link{color:#93b4ff!important}}
[data-ogsc] .ink{color:#fafafa!important}[data-ogsc] .soft{color:#a1a1aa!important}[data-ogsc] .link{color:#93b4ff!important}</style></head>
<body class="page" style="margin:0;padding:0;background:#ffffff;color:#18181b;font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${e(mail.preview)}${'&#847;&zwnj;&nbsp;'.repeat(60)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff">
<tr><td class="${mail.tone}" align="center" bgcolor="${TONE[mail.tone]}" style="background:${TONE[mail.tone]}">${outlook('<table role="presentation" width="560"><tr><td>')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td align="left" style="padding:28px 24px 32px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td><img src="${e(new URL('/icons/icon-192.png', safe(mail.origin)).href)}" alt="" width="52" height="52" style="display:block;border:0;border-radius:14px"></td><td class="ink" style="padding-left:12px;font-size:15px;font-weight:bold;color:#18181b">Beacon View</td></tr></table>
<h1 class="ink" style="margin:28px 0 ${action ? 24 : 0}px;font-size:36px;line-height:1.08;letter-spacing:-.02em;font-weight:800;color:#18181b;overflow-wrap:anywhere">${e(mail.title)}</h1>
${action ? button : ''}
</td></tr></table>${outlook('</td></tr></table>')}</td></tr>
<tr><td align="center">${outlook('<table role="presentation" width="560"><tr><td>')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td class="ink" align="left" style="padding:22px 24px 28px;font-size:15px;line-height:1.6;color:#18181b;overflow-wrap:anywhere">
${mail.details.map(e).join('<br>\n')}<p style="margin:14px 0 0">${e(mail.note)}</p>
${
  second
    ? `<p style="margin:18px 0 0"><a class="link" href="${e(second.url)}" style="color:#2563eb">${e(second.label)}</a><br><span class="soft" style="color:#63636b;font-size:14px">${e(second.why)}</span></p>\n`
    : ''
}<p class="soft" style="margin:28px 0 0;font-size:13px;line-height:1.5;color:#63636b">${e(mail.footer)}</p>
</td></tr></table>${outlook('</td></tr></table>')}</td></tr></table></body></html>`;
  return { subject: mail.subject, text: `${text}\n`, html };
}
