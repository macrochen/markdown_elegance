const http = require('https');
const crypto = require('crypto');

function getSecMsGec() {
  const unixEpochOffset = 11644473600;
  let ticks = Math.floor(Date.now() / 1000) + unixEpochOffset;
  ticks -= (ticks % 300);
  const ticksStr = (BigInt(ticks) * 10000000n).toString();
  const data = ticksStr + "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
  return crypto.createHash('sha256').update(data, 'ascii').digest('hex').toUpperCase();
}

function testOrigin() {
  const headers = {
    'Connection': 'Upgrade',
    'Upgrade': 'websocket',
    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
    'Sec-WebSocket-Version': '13',
    'Pragma': 'no-cache',
    'Cache-Control': 'no-cache',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
    'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
    'Cookie': 'muid=A7BC50956E5D664993A3AB243394E165;'
  };
  
  const gec = getSecMsGec();
  const path = `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&ConnectionId=12345678123456781234567812345678&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75`;

  const req = http.request({
    hostname: 'tts.macrochen-cn.workers.dev',
    port: 443,
    path: path,
    method: 'GET',
    headers: headers
  });

  req.on('response', (res) => {
    console.log('HTTP Response:', res.statusCode);
  });

  req.on('upgrade', (res, socket, head) => {
    console.log('Upgraded!', res.statusCode);
    socket.end();
  });

  req.on('error', (e) => {
    console.error('Error:', e);
  });

  req.end();
}

testOrigin();
