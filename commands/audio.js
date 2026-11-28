const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ffmpegPath = require('ffmpeg-static');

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

function getTargetMedia(content) {
  if (content?.videoMessage) {
    return { mediaMsg: content.videoMessage, type: 'video' };
  }
  if (content?.audioMessage) {
    return { mediaMsg: content.audioMessage, type: 'audio' };
  }
  const quoted = content?.extendedTextMessage?.contextInfo?.quotedMessage;
  const unwrapped =
    quoted?.ephemeralMessage?.message ||
    quoted?.viewOnceMessage?.message ||
    quoted?.viewOnceMessageV2?.message ||
    quoted;
  if (unwrapped?.videoMessage) {
    return { mediaMsg: unwrapped.videoMessage, type: 'video' };
  }
  if (unwrapped?.audioMessage) {
    return { mediaMsg: unwrapped.audioMessage, type: 'audio' };
  }
  return null;
}

module.exports = {
  name: 'toaudio',
  aliases: ['vn', 'mp3'],
  async execute({ sock, msg, content, text, downloadContentFromMessage }) {
    const target = getTargetMedia(content);
    if (!target) {
      await sock.sendMessage(
        msg.key.remoteJid,
        { text: 'Balas (*reply*) video atau audio dengan *!toaudio* (MP3) atau *!vn* (voice note).' },
        { quoted: msg }
      );
      return;
    }

    const isVn = text.toLowerCase().startsWith('!vn');
    const stream = await downloadContentFromMessage(target.mediaMsg, target.type);
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    const inputBuffer = Buffer.concat(chunks);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-'));
    const inputPath = path.join(tmpDir, target.type === 'video' ? 'input.mp4' : 'input.ogg');

    try {
      fs.writeFileSync(inputPath, inputBuffer);

      if (isVn) {
        const oggBuffer = await runFfmpeg([
          '-y',
          '-i', inputPath,
          '-vn',
          '-c:a', 'libopus',
          '-b:a', '64k',
          '-vbr', 'on',
          '-f', 'ogg',
          'pipe:1'
        ]);
        await sock.sendMessage(
          msg.key.remoteJid,
          {
            audio: oggBuffer,
            mimetype: 'audio/ogg; codecs=opus',
            ptt: true
          },
          { quoted: msg }
        );
      } else {
        const mp3Buffer = await runFfmpeg([
          '-y',
          '-i', inputPath,
          '-vn',
          '-c:a', 'libmp3lame',
          '-b:a', '128k',
          '-f', 'mp3',
          'pipe:1'
        ]);
        await sock.sendMessage(
          msg.key.remoteJid,
          {
            audio: mp3Buffer,
            mimetype: 'audio/mpeg',
            ptt: false
          },
          { quoted: msg }
        );
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
};
            
