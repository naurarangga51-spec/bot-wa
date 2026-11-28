const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

const PREFIX = '!';
const commands = new Map();

function loadCommands() {
  commands.clear();
  const cmdDir = path.join(__dirname, 'commands');
  if (!fs.existsSync(cmdDir)) {
    fs.mkdirSync(cmdDir, { recursive: true });
  }

  const files = fs.readdirSync(cmdDir).filter((f) => f.endsWith('.js'));
  for (const file of files) {
    const fullPath = path.join(cmdDir, file);
    delete require.cache[require.resolve(fullPath)];
    const cmd = require(fullPath);
    if (cmd && cmd.name && typeof cmd.execute === 'function') {
      commands.set(cmd.name.toLowerCase(), cmd);
      if (Array.isArray(cmd.aliases)) {
        for (const alias of cmd.aliases) {
          commands.set(alias.toLowerCase(), cmd);
        }
      }
    }
  }
}

function unwrapMessage(msg) {
  let content = msg.message;
  while (
    content?.ephemeralMessage ||
    content?.viewOnceMessage ||
    content?.viewOnceMessageV2 ||
    content?.documentWithCaptionMessage
  ) {
    content =
      content.ephemeralMessage?.message ||
      content.viewOnceMessage?.message ||
      content.viewOnceMessageV2?.message ||
      content.documentWithCaptionMessage?.message;
  }
  return content;
}

function extractText(content) {
  if (!content) return '';
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    ''
  ).trim();
}

async function startBot() {
  loadCommands();
  const { state, saveCreds } = await useMultiFileAuthState('session');

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: true
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      console.log('QR code tersedia di log.');
    }
    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log('Koneksi terputus. Reconnect:', shouldReconnect);
      if (shouldReconnect) {
        startBot();
      }
    } else if (connection === 'open') {
      console.log('Bot WhatsApp berhasil terhubung!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const msg = messages[0];
    if (!msg || !msg.message) return;
    if (msg.key.remoteJid === 'status@broadcast') return;
    if (msg.key.fromMe) return;

    const content = unwrapMessage(msg);
    const text = extractText(content);
    if (!text || !text.startsWith(PREFIX)) return;

    const body = text.slice(PREFIX.length).trim();
    const parts = body.split(/\s+/);
    const cmdName = (parts.shift() || '').toLowerCase();
    const args = parts;

    const cmd = commands.get(cmdName);
    if (!cmd) return;

    try {
      await cmd.execute({
        sock,
        msg,
        content,
        args,
        text,
        commands,
        downloadContentFromMessage
      });
    } catch (err) {
      console.error(`Error pada command ${cmdName}:`, err);
      await sock.sendMessage(
        msg.key.remoteJid,
        { text: `Terjadi kesalahan saat menjalankan perintah !${cmdName}.` },
        { quoted: msg }
      );
    }
  });
}

startBot();
    
