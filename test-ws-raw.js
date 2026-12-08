const http = require('https');

const req = http.request({
  hostname: 'tts.macrochen-cn.workers.dev',
  port: 443,
  path: '/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4',
  method: 'GET',
  headers: {
    'Connection': 'Upgrade',
    'Upgrade': 'websocket',
    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
    'Sec-WebSocket-Version': '13'
  }
});

req.on('response', (res) => {
  console.log('HTTP Response:', res.statusCode);
  res.on('data', d => console.log('Body:', d.toString()));
});

req.on('upgrade', (res, socket, head) => {
  console.log('Upgraded!', res.statusCode);
  socket.end();
});

req.on('error', (e) => {
  console.error('Error:', e);
});

req.end();
