import express from 'express';
import cors from 'cors';
import { FamPayVerifier } from 'fampay-verify';

const app = express();
app.use(cors());
app.use(express.json());

// Gmail jis par FamPay payment alerts aate hain
const GMAIL_USER = process.env.GMAIL_USER || 'shivasilare7667@gmail.com';
// 16-char Gmail App Password (spaces hata kar) - Render ke Environment me daalein
const GMAIL_APP_PASSWORD = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');

if (!GMAIL_APP_PASSWORD) {
  console.error('GMAIL_APP_PASSWORD env variable missing hai');
}

const verifier = new FamPayVerifier({
  gmail: GMAIL_USER,
  gmailAppPassword: GMAIL_APP_PASSWORD
});

// Ek UTR sirf ek hi baar verify ho - replay protection
const usedUtrs = new Set();

app.get('/', (req, res) => res.json({ ok: true, service: 'shivakirana-verify' }));
app.get('/health', (req, res) => res.json({ ok: true }));

// POST /verify  { "amount": "400.37", "utr": "123456789012" (optional) }
app.post('/verify', async (req, res) => {
  try {
    const { amount, utr } = req.body || {};
    if (!amount && !utr) {
      return res.status(400).json({ verified: false, message: 'amount ya utr zaroori hai' });
    }
    const payload = {};
    if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
      payload.amount = String(amount).trim();
    }
    if (utr && String(utr).trim() !== '') {
      payload.utr = String(utr).trim();
    }

    const result = await verifier.verifyPayment(payload);

    if (result && result.verified) {
      const key = (result.utr || payload.utr || '').trim();
      if (key && usedUtrs.has(key)) {
        return res.json({ verified: false, message: 'Ye UTR pehle use ho chuka hai' });
      }
      if (key) usedUtrs.add(key);
    }

    res.json({
      verified: !!(result && result.verified),
      amount: result?.amount ?? payload.amount ?? null,
      utr: result?.utr ?? '',
      sender_name: result?.sender_name ?? '',
      message: result?.message ?? ''
    });
  } catch (e) {
    res.status(500).json({ verified: false, message: e?.message || 'verify failed' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log('verify server running on port ' + port));
