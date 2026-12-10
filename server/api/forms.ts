import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';

const router = Router();

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = process.env.UPLOAD_DIR || '/tmp/ems-uploads';
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});

const upload = multer({ 
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'image/png',
      'image/jpeg'
    ];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type'));
    }
  }
});

// Mailchimp API configuration
const MAILCHIMP_API_KEY = process.env.MAILCHIMP_API_KEY || '';
const MAILCHIMP_LIST_ID = process.env.MAILCHIMP_LIST_ID || '';
const AGENTMAIL_API_KEY = process.env.AGENTMAIL_API_KEY || '';
const NOTIFICATION_EMAIL = process.env.NOTIFICATION_EMAIL || 'info@electricmotorsociety.com';
const AGENTMAIL_FROM = process.env.AGENTMAIL_FROM || 'herman1@agentmail.to';

// Form logs file path
const FORM_LOGS_PATH = process.env.FORM_LOGS_PATH || '/tmp/ems-form-logs.json';

// Extract datacenter from API key
const getDatacenter = () => {
  const parts = MAILCHIMP_API_KEY.split('-');
  return parts.length > 1 ? parts[parts.length - 1] : 'us1';
};

// Helper: Log form submission to JSON file
function logFormSubmission(formType: string, data: Record<string, unknown>) {
  const logEntry = {
    timestamp: new Date().toISOString(),
    formType,
    data
  };

  try {
    let logs: unknown[] = [];
    if (fs.existsSync(FORM_LOGS_PATH)) {
      const content = fs.readFileSync(FORM_LOGS_PATH, 'utf-8');
      logs = JSON.parse(content);
    }
    logs.push(logEntry);
    fs.writeFileSync(FORM_LOGS_PATH, JSON.stringify(logs, null, 2));
    console.log(`[FORM LOG] Saved to ${FORM_LOGS_PATH}`);
  } catch (error) {
    console.error('[FORM LOG] Error saving:', error);
  }
}

// Helper: Subscribe email to Mailchimp with tags
export async function subscribeToMailchimp(email: string, firstName: string, lastName: string, tags: string[], mergeFields?: Record<string, string>) {
  if (!MAILCHIMP_API_KEY || !MAILCHIMP_LIST_ID) {
    console.log('[MAILCHIMP] Not configured, skipping subscription');
    return { success: false, reason: 'not_configured' };
  }

  const dc = getDatacenter();
  const url = `https://${dc}.api.mailchimp.com/3.0/lists/${MAILCHIMP_LIST_ID}/members`;

  const data: Record<string, unknown> = {
    email_address: email,
    status: 'subscribed',
    tags: tags,
    merge_fields: {
      FNAME: firstName || '',
      LNAME: lastName || '',
      ...mergeFields
    }
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`anystring:${MAILCHIMP_API_KEY}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    });

    const result = await response.json();

    if (response.ok) {
      console.log(`[MAILCHIMP] Subscribed: ${email} with tags: ${tags.join(', ')}`);
      return { success: true };
    }

    if (result.title === 'Member Exists') {
      // Add tags to existing member
      const emailHash = crypto.createHash('md5').update(email.toLowerCase()).digest('hex');
      const tagUrl = `https://${dc}.api.mailchimp.com/3.0/lists/${MAILCHIMP_LIST_ID}/members/${emailHash}/tags`;
      
      await fetch(tagUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${Buffer.from(`anystring:${MAILCHIMP_API_KEY}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tags: tags.map(tag => ({ name: tag, status: 'active' }))
        }),
      });
      
      console.log(`[MAILCHIMP] Updated tags for existing member: ${email}`);
      return { success: true, existing: true };
    }

    console.error('[MAILCHIMP] Error:', result);
    return { success: false, error: result };
  } catch (error) {
    console.error('[MAILCHIMP] Exception:', error);
    return { success: false, error };
  }
}

// Helper: Send notification email via AgentMail
export async function sendNotificationEmail(subject: string, body: string) {
  if (!AGENTMAIL_API_KEY) {
    console.log('[AGENTMAIL] Not configured, logging only');
    console.log('='.repeat(60));
    console.log(`Subject: ${subject}`);
    console.log(body);
    console.log('='.repeat(60));
    return { success: false, reason: 'not_configured' };
  }

  try {
    // AgentMail API v0 endpoint: POST /v0/inboxes/{inbox_id}/messages/send
    const inboxId = encodeURIComponent(AGENTMAIL_FROM);
    const response = await fetch(`https://api.agentmail.to/v0/inboxes/${inboxId}/messages/send`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${AGENTMAIL_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: [NOTIFICATION_EMAIL],
        subject: subject,
        text: body
      }),
    });

    if (response.ok) {
      const result = await response.json();
      console.log(`[AGENTMAIL] Email sent to ${NOTIFICATION_EMAIL}:`, result.message_id || 'success');
      return { success: true };
    } else {
      const error = await response.text();
      console.error('[AGENTMAIL] Error:', error);
      return { success: false, error };
    }
  } catch (error) {
    console.error('[AGENTMAIL] Exception:', error);
    return { success: false, error };
  }
}

// Member inquiry form (bottom of Members page - NOT checkout)
router.post('/member-signup', async (req: Request, res: Response) => {
  const { name, email, organization, country } = req.body;
  
  console.log('[FORM SUBMISSION] Member Inquiry');
  
  // Log to file
  logFormSubmission('member-inquiry', { name, email, organization, country });
  
  // Parse name into first/last
  const nameParts = (name || '').trim().split(' ');
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  // Subscribe to Mailchimp with tags
  await subscribeToMailchimp(email, firstName, lastName, ['member-inquiry'], {
    COMPANY: organization || '',
    COUNTRY: country || ''
  });

  // Send notification email via AgentMail
  await sendNotificationEmail(
    `[EMS] Member Inquiry: ${name}`,
    `New member inquiry received:

Name: ${name}
Email: ${email}
Organization: ${organization || 'Not provided'}
Country: ${country || 'Not provided'}

Note: This is an inquiry from the Members page contact form, NOT a completed checkout.
For actual member signups, check Stripe dashboard.

Submitted: ${new Date().toISOString()}

---
Electric Motor Society
https://electricmotorsociety.com`
  );
  
  res.json({ success: true, message: 'Member inquiry received' });
});

// Sponsor inquiry form
router.post('/sponsor-inquiry', async (req: Request, res: Response) => {
  const { company, contact, email, phone, region, interestType, message } = req.body;
  
  const isFlagship = interestType === 'flagship-inquiry';
  const formType = isFlagship ? 'flagship-inquiry' : 'sponsor-inquiry';
  console.log(`[FORM SUBMISSION] ${formType}`);

  logFormSubmission(formType, { company, contact, email, phone, region, interestType, message });
  
  // Parse contact name
  const nameParts = (contact || '').trim().split(' ');
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  // Subscribe to Mailchimp with tags
  await subscribeToMailchimp(
    email,
    firstName,
    lastName,
    isFlagship ? ['flagship-inquiry'] : ['sponsor-inquiry', `interest-${interestType || 'unspecified'}`],
    {
      COMPANY: company || '',
      PHONE: phone || ''
    }
  );

  await sendNotificationEmail(
    isFlagship ? `[EMS] Flagship inquiry: ${company}` : `[EMS] Sponsor Inquiry: ${company}`,
    `${isFlagship ? 'New Flagship Partner inquiry received. Terms are agreed individually. No price is attached to this request.' : 'New sponsor inquiry received:'}

Company: ${company}
Contact: ${contact}
Email: ${email}
Phone: ${phone || 'Not provided'}
Region: ${region || 'Not provided'}
Interest Type: ${interestType || 'Not specified'}

Message:
${message || 'No message'}

Submitted: ${new Date().toISOString()}

---
Electric Motor Society
https://electricmotorsociety.com`
  );
  
  res.json({ success: true, message: 'Sponsor inquiry received' });
});

// University interest form
router.post('/university-interest', async (req: Request, res: Response) => {
  const { university, department, contact, email, region, collaborationType, message } = req.body;
  
  console.log('[FORM SUBMISSION] University Interest');
  
  // Log to file
  logFormSubmission('university-interest', { university, department, contact, email, region, collaborationType, message });
  
  // Parse contact name
  const nameParts = (contact || '').trim().split(' ');
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  // Subscribe to Mailchimp with tags
  await subscribeToMailchimp(email, firstName, lastName, ['university-interest', `collab-${collaborationType}`], {
    COMPANY: `${university} - ${department}` || ''
  });

  // Send notification email via AgentMail
  await sendNotificationEmail(
    `[EMS] University Interest: ${university}`,
    `New university interest received:

University: ${university}
Department/Lab: ${department || 'Not provided'}
Contact: ${contact}
Email: ${email}
Region: ${region || 'Not provided'}
Collaboration Type: ${collaborationType || 'Not specified'}

Message:
${message || 'No message'}

Submitted: ${new Date().toISOString()}

---
Electric Motor Society
https://electricmotorsociety.com`
  );
  
  res.json({ success: true, message: 'University interest received' });
});

// Motor quote form with file upload
router.post('/motor-quote', upload.single('file'), async (req: Request, res: Response) => {
  const { name, email, organization, motorType, powerRating, voltage, speed, specifications, message } = req.body;
  const file = req.file;
  
  console.log('[FORM SUBMISSION] Motor Quote Request');
  if (file) {
    console.log('[FORM SUBMISSION] File attached:', file.originalname, file.size, 'bytes');
  }
  
  // Log to file
  logFormSubmission('motor-quote', { 
    name, email, organization, motorType, powerRating, voltage, speed, specifications, message,
    fileName: file?.originalname || null,
    filePath: file?.path || null,
    fileSize: file?.size || null
  });
  
  // Parse name
  const nameParts = (name || '').trim().split(' ');
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  // Subscribe to Mailchimp with tags
  await subscribeToMailchimp(email, firstName, lastName, ['motor-quote', `motor-${motorType}`], {
    COMPANY: organization || ''
  });

  // Build email body
  let emailBody = `New motor quote request received:

Name: ${name}
Email: ${email}
Organization: ${organization || 'Not provided'}

Motor Specifications:
- Type: ${motorType || 'Not specified'}
- Power Rating: ${powerRating || 'Not specified'}
- Voltage: ${voltage || 'Not specified'}
- Speed (RPM): ${speed || 'Not specified'}
- Additional Specs: ${specifications || 'None'}

Message:
${message || 'No message'}
`;

  if (file) {
    emailBody += `
File Attached: ${file.originalname} (${(file.size / 1024).toFixed(1)} KB)
Server Path: ${file.path}

Note: The attachment is stored on the server. To access it, check the server logs or /tmp/ems-uploads/ directory.`;
  } else {
    emailBody += `
No file attached.`;
  }

  emailBody += `

Submitted: ${new Date().toISOString()}

---
Electric Motor Society
https://electricmotorsociety.com`;

  // Send notification email via AgentMail
  // Note: AgentMail attachment support would require additional API integration
  // For now, we notify about the file and store it on server
  await sendNotificationEmail(`[EMS] Motor Quote Request: ${name}`, emailBody);
  
  res.json({ success: true, message: 'Motor quote request received' });
});

// Heavy Rare Earth Exposure Checklist signup.
// Uses the same sinks as the other EMS forms. No new vendor is added.
//
// Where a signup goes:
// 1. JSON append at FORM_LOGS_PATH (default /tmp/ems-form-logs.json).
//    On Render this disk is ephemeral, so the file is a local backup only.
// 2. Mailchimp, tag "rare-earth-checklist", when MAILCHIMP_API_KEY and
//    MAILCHIMP_LIST_ID are set. COMPANY is sent as a merge field, same as
//    the member and sponsor forms. Role is not a Mailchimp field.
// 3. A notification email via AgentMail when AGENTMAIL_API_KEY is set,
//    from AGENTMAIL_FROM (default herman1@agentmail.to) to NOTIFICATION_EMAIL
//    (default info@electricmotorsociety.com).
//
// The printable sheet is shown in the browser after this returns success.
// Nothing emails the checklist to the visitor.
router.post('/rare-earth-checklist', async (req: Request, res: Response) => {
  const name = String(req.body?.name || '').trim().slice(0, 200);
  const email = String(req.body?.email || '').trim().slice(0, 200);
  const company = String(req.body?.company || '').trim().slice(0, 200);
  const role = String(req.body?.role || '').trim().slice(0, 200);

  if (!name || !email || !company) {
    return res.status(400).json({ error: 'Name, email, and company are required' });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please provide a valid email address' });
  }

  console.log('[FORM SUBMISSION] Rare earth checklist');

  logFormSubmission('rare-earth-checklist', { name, email, company, role });

  const nameParts = name.split(' ');
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  await subscribeToMailchimp(email, firstName, lastName, ['rare-earth-checklist'], {
    COMPANY: company,
  });

  await sendNotificationEmail(
    `[EMS] Rare earth checklist: ${name}`,
    `Someone requested the Heavy Rare Earth Exposure Checklist.

Name: ${name}
Email: ${email}
Company: ${company}
Role: ${role || 'Not provided'}

The printable checklist was shown in their browser. This list does not email the checklist to them.

Submitted: ${new Date().toISOString()}

---
Electric Motor Society
https://electricmotorsociety.com/rare-earth-checklist`
  );

  res.json({ success: true, message: 'Checklist signup received' });
});

// Magnet-Free Motor Trade-Off Sheet signup.
// Same sinks as /rare-earth-checklist. No new vendor is added.
//
// Where a signup goes:
// 1. JSON append at FORM_LOGS_PATH (default /tmp/ems-form-logs.json).
//    On Render this disk is ephemeral, so the file is a local backup only.
// 2. Mailchimp, tag "magnet-free-tradeoff-sheet", when MAILCHIMP_API_KEY and
//    MAILCHIMP_LIST_ID are set. COMPANY is sent as a merge field. Role is not
//    a Mailchimp field.
// 3. A notification email via AgentMail when AGENTMAIL_API_KEY is set,
//    from AGENTMAIL_FROM (default herman1@agentmail.to) to NOTIFICATION_EMAIL
//    (default info@electricmotorsociety.com).
//
// The PDF is a static file the browser downloads after this returns success.
// Nothing emails the PDF to the visitor.
router.post('/magnet-free-tradeoff-sheet', async (req: Request, res: Response) => {
  const name = String(req.body?.name || '').trim().slice(0, 200);
  const email = String(req.body?.email || '').trim().slice(0, 200);
  const company = String(req.body?.company || '').trim().slice(0, 200);
  const role = String(req.body?.role || '').trim().slice(0, 200);

  if (!name || !email || !company) {
    return res.status(400).json({ error: 'Name, email, and company are required' });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Please provide a valid email address' });
  }

  console.log('[FORM SUBMISSION] Magnet-free trade-off sheet');

  logFormSubmission('magnet-free-tradeoff-sheet', { name, email, company, role });

  const nameParts = name.split(' ');
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';

  await subscribeToMailchimp(email, firstName, lastName, ['magnet-free-tradeoff-sheet'], {
    COMPANY: company,
  });

  await sendNotificationEmail(
    `[EMS] Magnet-free trade-off sheet: ${name}`,
    `Someone requested the Magnet-Free Motor Trade-Off Sheet.

Name: ${name}
Email: ${email}
Company: ${company}
Role: ${role || 'Not provided'}

The PDF was offered in their browser. This list does not email the PDF to them.

Submitted: ${new Date().toISOString()}

---
Electric Motor Society
https://electricmotorsociety.com/magnet-free-tradeoff-sheet`
  );

  res.json({ success: true, message: 'Trade-off sheet signup received' });
});

function adminTokenMatches(provided: string, expected: string) {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

// Form logs include email addresses. Require ADMIN_TOKEN.
// Unset token hides the route. A wrong token is unauthorized.
router.get('/logs', async (req: Request, res: Response) => {
  const expected = process.env.ADMIN_TOKEN || '';
  if (!expected) {
    return res.status(404).json({ error: 'Not found' });
  }

  const authorization = req.headers.authorization;
  const bearer = typeof authorization === 'string' && authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length).trim()
    : '';
  const headerToken = req.headers['x-admin-token'];
  const provided = bearer || (typeof headerToken === 'string' ? headerToken : '');
  if (!provided || !adminTokenMatches(provided, expected)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    if (fs.existsSync(FORM_LOGS_PATH)) {
      const content = fs.readFileSync(FORM_LOGS_PATH, 'utf-8');
      const logs = JSON.parse(content);
      res.json({ success: true, logs });
    } else {
      res.json({ success: true, logs: [] });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to read logs' });
  }
});

export default router;
