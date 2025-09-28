/* WhatsApp Bot Starter (Node.js + Baileys) Single-file starter with group management + chatbot fallback.

Files included below in this single document:

index.js           (the bot)

package.json       (dependencies)

README (setup + deploy notes)

.env.sample        (environment variables)


HOW IT WORKS (short):

Uses baileys (WhatsApp Web protocol) to connect (QR or saved auth).

Listens for messages and group updates.

Implements commands with prefix ! (admin-guarded where appropriate).

Basic chatbot: calls OpenAI's API if OPENAI_API_KEY is set; otherwise uses canned replies.

Saves session credentials to auth_info.json so you don't scan QR every time.


IMPORTANT:

Use responsibly. Automating WhatsApp can break WhatsApp's terms of service if abused.

You must be a group admin to perform admin actions (bot must also be admin for some actions).


---- index.js (start here) ---- */

// index.js const { default: makeWASocket, useSingleFileAuthState, DisconnectReason, fetchLatestBaileysVersion, delay, makeCacheableSignalKeyStore } = require('@adiwajshing/baileys'); const { Boom } = require('@hapi/boom'); const fs = require('fs'); const P = require('pino'); const path = require('path'); require('dotenv').config();

const SESSION_FILE = './auth_info.json'; const { state, saveState } = useSingleFileAuthState(SESSION_FILE);

const BOT_PREFIX = '!'; const OWNER = process.env.BOT_OWNER || ''; // your number in international format without +, eg: 1234567890

// Optional OpenAI integration. If you set OPENAI_API_KEY the bot will use it for chat responses. const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';

async function startBot() { const { version, isLatest } = await fetchLatestBaileysVersion(); console.log('Baileys using WA version', version.join('.'), 'isLatest:', isLatest);

const sock = makeWASocket({ logger: P({ level: 'silent' }), printQRInTerminal: true, auth: state, // you can add browser config or other options here });

sock.ev.on('creds.update', saveState);

sock.ev.on('connection.update', (update) => { const { connection, lastDisconnect } = update; if (connection === 'close') { const shouldReconnect = (lastDisconnect?.error && new Boom(lastDisconnect.error).output?.statusCode !== DisconnectReason.loggedOut) || false; console.log('connection closed due to', lastDisconnect?.error, ', reconnecting', shouldReconnect); if (shouldReconnect) startBot(); } else if (connection === 'open') { console.log('Connected ✅'); } });

// Message handler sock.ev.on('messages.upsert', async (m) => { try { const messages = m.messages; for (const msg of messages) { if (!msg.message || msg.key && msg.key.remoteJid === 'status@broadcast') continue; await handleMessage(sock, msg); } } catch (err) { console.error('messages.upsert error', err); } });

// Group updates (like subject change, participants added/removed) sock.ev.on('groups.update', (updates) => { for (const u of updates) { console.log('Group update', u); } });

// Participant updates (join/leave/promote/demote) are found in group-participants.update sock.ev.on('group-participants.update', async (update) => { try { const jid = update.id; for (const p of update.participants) { if (update.action === 'add') { await sock.sendMessage(jid, { text: Welcome @${p.split('@')[0]}! 🎉 }, { mentions: [p] }); } else if (update.action === 'remove') { // do nothing or say bye } else if (update.action === 'promote') { await sock.sendMessage(jid, { text: Congrats @${p.split('@')[0]} — now an admin! 🏷️ }, { mentions: [p] }); } else if (update.action === 'demote') { await sock.sendMessage(jid, { text: @${p.split('@')[0]} was demoted. }, { mentions: [p] }); } } } catch (err) { console.error('group-participants.update error', err); } });

return sock; }

async function handleMessage(sock, msg) { const sender = msg.key.participant || msg.key.remoteJid; const from = msg.key.remoteJid; const isGroup = from.endsWith('@g.us'); const messageType = Object.keys(msg.message)[0]; const body = (messageType === 'conversation' && msg.message.conversation) || (messageType === 'extendedTextMessage' && msg.message.extendedTextMessage.text) || '';

// ignore messages from self if (msg.key && msg.key.fromMe) return;

// Log basic info console.log('msg from', sender, 'in', from, '|', body.substring(0, 100));

// Command handling if (body.startsWith(BOT_PREFIX)) { const args = body.slice(BOT_PREFIX.length).trim().split(/\s+/); const cmd = args.shift().toLowerCase();

// Map of commands
switch (cmd) {
  case 'ping':
    await sock.sendMessage(from, { text: 'Pong! 🏓' });
    break;

  case 'adminadd':
    // usage: !adminadd 234xxxxxxxxx
    if (!isGroup) return sendText(sock, from, 'This command only works in groups.');
    if (!(await isUserAdmin(sock, from, sender))) return sendText(sock, from, 'You need to be an admin to use this.');
    if (!args[0]) return sendText(sock, from, 'Usage: !adminadd <number_without_plus>');
    try {
      const target = args[0] + '@s.whatsapp.net';
      await sock.groupParticipantsUpdate(from, [target], 'promote');
      sendText(sock, from, `Promoted ${args[0]} to admin.`);
    } catch (err) {
      sendText(sock, from, 'Failed to promote: ' + err.message);
    }
    break;

  case 'admindel':
    // demote
    if (!isGroup) return sendText(sock, from, 'This command only works in groups.');
    if (!(await isUserAdmin(sock, from, sender))) return sendText(sock, from, 'You need to be an admin to use this.');
    if (!args[0]) return sendText(sock, from, 'Usage: !admindel <number_without_plus>');
    try {
      const target = args[0] + '@s.whatsapp.net';
      await sock.groupParticipantsUpdate(from, [target], 'demote');
      sendText(sock, from, `Demoted ${args[0]}.`);
    } catch (err) {
      sendText(sock, from, 'Failed to demote: ' + err.message);
    }
    break;

  case 'kick':
    // usage: !kick 234xxxxxxx
    if (!isGroup) return sendText(sock, from, 'This command only works in groups.');
    if (!(await isUserAdmin(sock, from, sender))) return sendText(sock, from, 'You need to be an admin to use this.');
    if (!args[0]) return sendText(sock, from, 'Usage: !kick <number_without_plus>');
    try {
      const target = args[0] + '@s.whatsapp.net';
      await sock.groupParticipantsUpdate(from, [target], 'remove');
      sendText(sock, from, `Kicked ${args[0]} from the group.`);
    } catch (err) {
      sendText(sock, from, 'Failed to kick: ' + err.message);
    }
    break;

  case 'setsubject':
    if (!isGroup) return sendText(sock, from, 'This command only works in groups.');
    if (!(await isUserAdmin(sock, from, sender))) return sendText(sock, from, 'You need to be an admin to use this.');
    const newSubj = args.join(' ');
    if (!newSubj) return sendText(sock, from, 'Usage: !setsubject New subject here');
    try {
      await sock.groupUpdateSubject(from, newSubj);
      sendText(sock, from, `Group subject set to: ${newSubj}`);
    } catch (err) {
      sendText(sock, from, 'Failed to set subject: ' + err.message);
    }
    break;

  case 'chat':
    // usage: !chat Some question
    const q = args.join(' ');
    if (!q) return sendText(sock, from, 'Usage: !chat <your question>');
    const reply = await getChatbotReply(q, sender);
    sendText(sock, from, reply);
    break;

  case 'help':
    sendText(sock, from, helpText());
    break;

  default:
    sendText(sock, from, `Unknown command. Type !help for a list.`);
}

return;

}

// Auto-moderation example: delete messages containing banned words (requires bot to be admin) // NOTE: Deleting messages via API requires message ID and admin power — Baileys supports message delete if bot has rights // Simple auto-reply if message mentions the bot's number or contains 'bot' const lower = body.toLowerCase(); if (lower.includes('bot') || lower.includes('hello bot') || lower.includes('hey bot')) { const reply = await getChatbotReply(body, sender); sendText(sock, from, reply); } }

function helpText() { return Bot commands:\n !ping - check bot is alive\n!help - this help\n!chat <text> - ask the bot (uses OpenAI if configured)\n\nGroup admin commands (group only, you must be admin):\n!adminadd <number> - promote user\n!admindel <number> - demote user\n!kick <number> - remove user\n!setsubject <text> - change group subject\n; }

async function getChatbotReply(prompt, sender) { if (!OPENAI_API_KEY) { // fallback: simple canned reply return I can't reach OpenAI (no API key). You said: "${prompt}" — I'm a simple bot.; }

// If OPENAI_API_KEY is set, call OpenAI's Chat Completion endpoint. // Use node-fetch (in package.json). Keep the call lightweight. try { const fetch = require('node-fetch'); const res = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': Bearer ${OPENAI_API_KEY}, }, body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], max_tokens: 200, }), }); if (!res.ok) { console.error('OpenAI error', res.status); const txt = await res.text(); console.error(txt); return 'Sorry, OpenAI responded with an error.'; } const j = await res.json(); const answer = j.choices?.[0]?.message?.content || 'No reply.'; return answer; } catch (err) { console.error('OpenAI call failed', err); return 'Chatbot error: ' + err.message; } }

async function isUserAdmin(sock, groupJid, userJid) { try { const metadata = await sock.groupMetadata(groupJid); const participants = metadata.participants || []; const p = participants.find(x => x.id === (userJid.includes('@') ? userJid : userJid + '@s.whatsapp.net')); return p && p.isAdmin || p && p.isSuperAdmin || false; } catch (err) { console.error('isUserAdmin error', err); return false; } }

function sendText(sock, to, text) { return sock.sendMessage(to, { text }); }

// Start the bot startBot().catch(err => console.error('startBot error', err));

/* ---- package.json ---- { "name": "whatsapp-bot-starter", "version": "1.0.0", "main": "index.js", "license": "MIT", "dependencies": { "@adiwajshing/baileys": "^5.0.0", "node-fetch": "^2.6.7", "pino": "^8.0.0", "dotenv": "^16.0.0" } } */

/* ---- .env.sample ---- BOT_OWNER=234XXXXXXXXX OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx

(Optional) set NODE_ENV=production when deploying

*/

/* ---- README ---- Quick setup:

1. Create a folder and save this file as index.js (or copy into separate files as desired).


2. Create package.json (see above) or run npm init -y then npm i @adiwajshing/baileys node-fetch pino dotenv.


3. Create a .env file from .env.sample and set BOT_OWNER (your number) and optionally OPENAI_API_KEY.


4. Start the bot: node index.js. Scan the QR code with WhatsApp on your phone.


5. After first successful connection, credentials are saved to auth_info.json. Keep that file safe.



Deploying on Termux:

Install Node.js in Termux, git clone this repo, npm install, then node index.js.

Keep Termux session alive using e.g. tsu or a process manager like pm2 (pm2 can be installed via npm, but may need tweaks on Android).


Deploying on a VPS or cloud:

Push this code to GitHub, then deploy to a VPS (DigitalOcean) or services like Railway/Render.

For GitHub -> cloud deployments, use env variables to store OPENAI_API_KEY and BOT_OWNER.


Notes and limitations:

Some group actions require the bot to be an admin.

WhatsApp Web protocol can break when WhatsApp changes things; keep baileys updated.

Respect user privacy and WhatsApp's terms. */


