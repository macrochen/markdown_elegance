const http = require('https');
const crypto = require('crypto');

function getSecMsGec() {
  const unixEpochOffset = 11644473600n;
  const timeInSeconds = BigInt(Math.floor(Date.now() / 1000));
  const ticks = (timeInSeconds + unixEpochOffset) * 10000000n;
  const roundedTicks = ticks - (ticks % 3000000000n);
  const data = roundedTicks.toString() + "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
  return crypto.createHash('sha256').update(data, 'ascii').digest('hex').toUpperCase();
}

function testOrigin() {
  const headers = {
    'Connection': 'Upgrade',
    'Upgrade': 'websocket',
    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
    'Sec-WebSocket-Version': '13',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
    'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold'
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
    res.on('data', d => console.log(d.toString()));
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
