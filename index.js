import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} from '@whiskeysockets/baileys';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// GANTI DENGAN NOMOR WA CADANGAN (format internasional tanpa '+' dan tanpa '0' di depan)
const PAIRING_NUMBER = '6283173878401';
const PREFIX = '!';
const SESSION_DIR = path.join(__dirname, 'session');
const COMMANDS_DIR = path.join(__dirname, 'commands');

const commands = new Map();
let pairingRequested = false;

async function loadCommands() {
  commands.clear();
  if (!fs.existsSync(COMMANDS_DIR)) return;

  const files = fs.readdirSync(COMMANDS_DIR).filter((f) => f.endsWith('.js'));
  for (const file of files) {
    const filePath = path.join(COMMANDS_DIR, file);
    const mod = await import(`${filePath}?update=${Date.now()}`);
    const cmd = mod.default || mod;
    if (cmd && Array.isArray(cmd.commands) && typeof cmd.execute === 'function') {
      for (const name of cmd.commands) {
        commands.set(name.toLowerCase(), cmd);
      }
    }
  }
}

function extractText(msg) {
  const m = msg.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

async function startBot() {
  await loadCommands();

  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Ubuntu', 'Chrome', '20.0.04']
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (
      (qr || connection === 'connecting') &&
      !sock.authState.creds.registered &&
      !pairingRequested
    ) {
      pairingRequested = true;
      try {
        await new Promise((r) => setTimeout(r, 2000));
        const cleanNumber = PAIRING_NUMBER.replace(/[^0-9]/g, '');
        const code = await sock.requestPairingCode(cleanNumber);
        console.log('====================================');
        console.log('PAIRING CODE WA:', code);
        console.log('====================================');
      } catch (err) {
        pairingRequested = false;
        console.log('Gagal mengambil pairing code:', err?.message || err);
      }
    }

    if (connection === 'close') {
      pairingRequested = false;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log('Koneksi terputus. Status:', statusCode, '| Reconnect:', shouldReconnect);
      if (shouldReconnect) {
        startBot();
      } else {
        console.log('Sesi logged out. Hapus folder session/ jika perlu pair ulang.');
      }
    } else if (connection === 'open') {
      pairingRequested = false;
      console.log('Bot WhatsApp berhasil terhubung!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg || !msg.message || msg.key.fromMe) return;

    const body = extractText(msg);
    if (!body.startsWith(PREFIX)) return;

    const args = body.slice(PREFIX.length).trim().split(/\s+/);
    const commandName = (args.shift() || '').toLowerCase();
    const handler = commands.get(commandName);

    if (!handler) return;

    try {
      await handler.execute({ sock, msg, args, commandName, body });
    } catch (err) {
      console.error(`Error pada command !${commandName}:`, err);
      try {
        await sock.sendMessage(
          msg.key.remoteJid,
          { text: `Terjadi error saat menjalankan !${commandName}.` },
          { quoted: msg }
        );
      } catch (_) {}
    }
  });
}

startBot().catch((err) => {
  console.error('Fatal error saat menjalankan bot:', err);
});
