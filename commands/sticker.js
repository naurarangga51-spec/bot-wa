const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ffmpegPath = require('ffmpeg-static');
const webp = require('node-webpmux');

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args);
    const chunks = [];
    const errChunks = [];
    proc.stdout.on('data', (d) => chunks.push(d));
    proc.stderr.on('data', (d) => errChunks.push(d));
    proc.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(Buffer.concat(errChunks).toString() || `FFmpeg exit ${code}`));
    });
    proc.on('error', reject);
  });
}

async function addExif(webpBuffer, packName, authorName) {
  const img = new webp.Image();
  await img.load(webpBuffer);

  const json = {
    'sticker-pack-id': 'bot-wa-pack',
    'sticker-pack-name': packName,
    'sticker-pack-publisher': authorName
  };
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);
  const jsonBuff = Buffer.from(JSON.stringify(json), 'utf8');
  const exif = Buffer.concat([exifAttr, jsonBuff]);
  exif.writeUIntLE(jsonBuff.length, 14, 4);

  img.exif = exif;
  return await img.save(null);
}

function getTargetImage(content, msg) {
  if (content?.imageMessage) {
    return { mediaMsg: content.imageMessage, type: 'image' };
  }
  const quoted = content?.extendedTextMessage?.contextInfo?.quotedMessage;
  const unwrapped =
    quoted?.ephemeralMessage?.message ||
    quoted?.viewOnceMessage?.message ||
    quoted?.viewOnceMessageV2?.message ||
    quoted;
  if (unwrapped?.imageMessage) {
    return { mediaMsg: unwrapped.imageMessage, type: 'image' };
  }
  return null;
}

module.exports = {
  name: 'sticker',
  aliases: ['s', 'stiker'],
  async execute({ sock, msg, content, downloadContentFromMessage }) {
    const target = getTargetImage(content, msg);
    if (!target) {
      await sock.sendMessage(
        msg.key.remoteJid,
        { text: 'Kirim gambar dengan caption *!s* atau balas (*reply*) gambar pakai *!s*.' },
        { quoted: msg }
      );
      return;
    }

    const stream = await downloadContentFromMessage(target.mediaMsg, target.type);
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const inputBuffer = Buffer.concat(chunks);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sticker-'));
    const inputPath = path.join(tmpDir, 'input.jpg');

    try {
      fs.writeFileSync(inputPath, inputBuffer);
      const rawWebp = await runFfmpeg([
        '-y',
        '-i', inputPath,
        '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
        '-vcodec', 'libwebp',
        '-lossless', '0',
        '-compression_level', '4',
        '-q:v', '75',
        '-loop', '0',
        '-preset', 'picture',
        '-an',
        '-vsync', '0',
        '-f', 'webp',
        'pipe:1'
      ]);

      const finalSticker = await addExif(rawWebp, 'Bot WA', 'Multi-Fitur');
      await sock.sendMessage(
        msg.key.remoteJid,
        { sticker: finalSticker },
        { quoted: msg }
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
};
        
