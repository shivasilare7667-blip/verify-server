import express from 'express';
import cors from 'cors';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

const app = express();
app.use(cors());
app.use(express.json());

// dono Gmail accounts (Render ke Environment me se)
const ACCOUNTS = [
  {
    user: process.env.GMAIL_USER || '',
    pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '')
  },
  {
    user: process.env.GMAIL_USER_2 || '',
    pass: (process.env.GMAIL_APP_PASSWORD_2 || '').replace(/\s+/g, '')
  }
].filter(a => a.user && a.pass);

if (!ACCOUNTS.length) {
  console.error('Koi GMAIL_USER / GMAIL_APP_PASSWORD env variable nahi mila');
}

const usedUtrs = new Set();
const WINDOW_MINUTES = 60;

app.get('/', (req, res) => res.json({ ok: true, service: 'shivakirana-verify' }));
app.get('/health', (req, res) => res.json({ ok: true, accounts: ACCOUNTS.length }));

async function fetchMailsFrom(account) {
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: account.user, pass: account.pass },
    logger: false
  });
  await client.connect();
  const mails = [];
  try {
    await client.mailboxOpen('INBOX');
    const total = client.mailbox.exists;
    if (!total) return mails;
    const start = Math.max(1, total - 39); // aakhri 40 emails
    for await (const msg of client.fetch(`${start}:*`, { source: true })) {
      try {
        const p = await simpleParser(msg.source);
        mails.push({
          subject: p.subject || '',
          from: p.from?.text || '',
          text: `${p.subject || ''}\n${p.text || ''}\n${typeof p.html === 'string' ? p.html : ''}`,
          date: p.date ? p.date.getTime() : Date.now()
        });
      } catch (e) { /* skip bad mail */ }
    }
  } finally {
    await client.logout();
  }
  return mails;
}

async function fetchRecentMails() {
  const all = [];
  for (const acc of ACCOUNTS) {
    try {
      all.push(...await fetchMailsFrom(acc));
    } catch (e) {
      console.error('mail fetch fail', acc.user, e.message);
    }
  }
  return all;
}

function parseCredit(mail) {
  const t = mail.text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const U = t.toUpperCase();

  const isCredit = /CREDITED|CREDIT ALERT|RECEIVED|PAYMENT RECEIVED|PAYMENT SUCCESSFUL|DEPOSIT|ADDED TO|MONEY RECEIVED|PAID TO YOU/.test(U);
  if (!isCredit) return null;

  const am = t.match(/(?:RS\.?|INR|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i)
    || t.match(/([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:INR|RUPEES)/i);
  if (!am) return null;
  const amount = parseFloat(am[1].replace(/,/g, ''));
  if (!amount) return null;

  const um = U.match(/(?:UTR|RRN|REF(?:ERENCE)?(?:\s*(?:NO|NUMBER|ID))?|TXN\s*(?:ID)?|TRANSACTION\s*(?:ID)?)[:\s#\-]*([0-9A-Z]{6,22})/);
  const utr = um ? um[1] : '';

  const nm = U.match(/(?:FROM|BY)\s+([A-Z][A-Z ]{2,30}?)(?:\s+ON|\s+REF|$|\()/);
  const sender = nm ? nm[1].trim() : '';

  return { amount, utr, sender, date: mail.date };
}

// POST /verify { "amount": "104.00", "utr": "123456789012" (optional) }
app.post('/verify', async (req, res) => {
  try {
    const { amount, utr } = req.body || {};
    const wantAmount = amount !== undefined && amount !== null && String(amount).trim() !== ''
      ? parseFloat(String(amount)) : null;
    const wantUtr = (utr || '').toString().trim();

    if (wantAmount === null && !wantUtr) {
      return res.status(400).json({ verified: false, message: 'amount ya utr zaroori hai' });
    }

    const mails = await fetchRecentMails();
    const now = Date.now();

    for (const mail of mails) {
      if (now - mail.date > WINDOW_MINUTES * 60 * 1000) continue;
      const c = parseCredit(mail);
      if (!c) continue;

      if (wantUtr && c.utr && c.utr.toUpperCase() !== wantUtr.toUpperCase()) continue;
      if (wantAmount !== null && Math.abs(c.amount - wantAmount) > 0.005) continue;

      const key = c.utr || `${c.amount}-${c.date}`;
      if (usedUtrs.has(key)) {
        return res.json({ verified: false, message: 'Ye payment pehle use ho chuka hai' });
      }
      usedUtrs.add(key);

      return res.json({
        verified: true,
        amount: c.amount,
        utr: c.utr,
        sender_name: c.sender,
        message: 'Payment mil gaya'
      });
    }

    res.json({ verified: false, message: 'Payment abhi tak nahi mila' });
  } catch (e) {
    res.status(500).json({ verified: false, message: e?.message || 'verify failed' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log('verify server running on port ' + port));
