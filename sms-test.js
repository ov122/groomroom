'use strict';

/**
 * Twilio check / test sender.
 *
 *   node sms-test.js            → show what the account can and cannot do
 *   node sms-test.js +9198...   → send a real test text to that number
 *
 * Prints Twilio's own error text when something is wrong, so the fix is never
 * a guess.
 */

require('./env');

const sms = require('./sms');

const SID = process.env.TWILIO_ACCOUNT_SID || '';
const TOKEN = process.env.TWILIO_AUTH_TOKEN || '';
const AUTH = Buffer.from(`${SID}:${TOKEN}`).toString('base64');

async function get(path) {
  const res = await fetch(`https://api.twilio.com/2010-04-01${path}`, {
    headers: { Authorization: `Basic ${AUTH}` },
  });
  return res.json();
}

async function main() {
  const target = process.argv[2];

  console.log('Twilio — account check');
  console.log('─'.repeat(52));

  const account = await get(`/Accounts/${encodeURIComponent(SID)}.json`);
  if (account.message) {
    console.log('credentials : INVALID —', account.message);
    return;
  }
  console.log(`account     : ${account.friendly_name} (${account.type}, ${account.status})`);

  const balance = await get(`/Accounts/${encodeURIComponent(SID)}/Balance.json`);
  console.log(`balance     : ${balance.balance} ${balance.currency}`);

  const numbers = await get(`/Accounts/${encodeURIComponent(SID)}/IncomingPhoneNumbers.json`);
  const list = numbers.incoming_phone_numbers || [];
  console.log(`senders     : ${list.length}${list.length ? ' → ' + list.map((n) => n.phone_number).join(', ') : '  ← none, so nothing can be sent'}`);

  const verified = await get(`/Accounts/${encodeURIComponent(SID)}/OutgoingCallerIds.json`);
  const ids = verified.outgoing_caller_ids || [];
  console.log(`verified    : ${ids.length}${ids.length ? ' → ' + ids.map((v) => v.phone_number).join(', ') : '  ← trial accounts can only text verified numbers'}`);

  console.log(`TWILIO_FROM : ${sms.from || '(not set — texts are logged, not sent)'}`);
  console.log('─'.repeat(52));

  if (!target) {
    console.log('Add a number, then run:  node sms-test.js +91XXXXXXXXXX');
    return;
  }

  console.log(`sending to  : ${sms.toE164(target)}`);
  try {
    const sent = await sms.send({ to: target, body: 'GroomRoom: test message. If you got this, texting works.' });
    console.log(`sent        : ${sent.status} (${sent.sid})`);
  } catch (err) {
    console.log(`FAILED      : ${err.message}`);
    if (err.twilio) console.log('twilio code :', err.twilio.code);
  }
}

main().catch((err) => {
  console.error('Unexpected:', err.message);
  process.exit(1);
});
