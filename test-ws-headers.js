const http = require('https');

function testOrigin(origin) {
  const headers = {
    'Connection': 'Upgrade',
    'Upgrade': 'websocket',
    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
    'Sec-WebSocket-Version': '13',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0'
  };
  if (origin) headers['Origin'] = origin;

  const req = http.request({
    hostname: 'speech.platform.bing.com',
    port: 443,
    path: '/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4',
    method: 'GET',
    headers: headers
  });

  req.on('response', (res) => {
    console.log('Origin:', origin, '-> HTTP Response:', res.statusCode);
  });

  req.on('upgrade', (res, socket, head) => {
    console.log('Origin:', origin, '-> Upgraded!', res.statusCode);
    socket.end();
  });

  req.on('error', (e) => {
    console.error('Error:', e);
  });

  req.end();
}

testOrigin('chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold');
testOrigin('chrome-extension://xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
testOrigin('https://www.bing.com');
testOrigin('');
