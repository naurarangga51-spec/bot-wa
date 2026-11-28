const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

const PAIRING_NUMBER = '6283173878401';
const PREFIX = '!';
const SESSION_DIR = path.join(__dirname, 'session');
const COMMANDS_DIR = path.join(__dirname, 'commands');

const commands = new Map();
let pairingRequested = false;

function loadCommands() {
  commands.clear();
  if (!fs.existsSync(COMMANDS_DIR)) return;

  const files = fs.readdirSync(COMMANDS_DIR).filter((f) => f.endsWith('.js'));
  for (const file of files) {
    const filePath = path.join(COMMANDS_DIR, file);
    delete require.cache[require.resolve(filePath)];
    const mod = require(filePath);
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

function clearSession() {
  try {
    if (fs.existsSync(SESSION_DIR)) {
      fs.rmSync(SESSION_DIR, { recursive: true, force: true });
      console.log('Folder session/ lama berhasil dibersihkan.');
    }
  } catch (err) {
    console.log('Gagal menghapus folder session/:', err?.message || err);
  }
}

async function startBot() {
  loadCommands();

  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Mac OS', 'Safari', '14.4.1'],
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000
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
        await new Promise((r) => setTimeout(r, 3000));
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
      const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401;

      console.log('Koneksi terputus. Status:', statusCode, '| LoggedOut:', isLoggedOut);

      if (isLoggedOut) {
        clearSession();
        setTimeout(() => startBot(), 3000);
      } else {
        setTimeout(() => startBot(), 3000);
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
