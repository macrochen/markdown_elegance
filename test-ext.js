const puppeteer = require('puppeteer');
const path = require('path');

(async () => {
  const extensionPath = path.resolve('/Users/shi/workspace/markdown_elegance');
  const browser = await puppeteer.launch({
    headless: 'new', // new headless supports extensions
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`
    ]
  });

  const page = await browser.newPage();
  // Open the extension's index.html
  // First we need to find the extension ID.
  const targets = await browser.targets();
  const extensionTarget = targets.find(t => t.type() === 'service_worker');
  if (!extensionTarget) {
    console.error("Extension not loaded properly");
    await browser.close();
    return;
  }
  const extensionUrl = extensionTarget.url();
  const extensionId = extensionUrl.split('/')[2];
  
  await page.goto(`chrome-extension://${extensionId}/index.html`);
  
  // Try to open websocket
  const result = await page.evaluate(async () => {
    return new Promise(async (resolve) => {
      try {
        const unixEpochOffset = 11644473600;
        let ticks = Math.floor(Date.now() / 1000) + unixEpochOffset;
        ticks -= (ticks % 300);
        const ticksStr = (BigInt(ticks) * 10000000n).toString();
        const data = ticksStr + "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
        
        const msgUint8 = new TextEncoder().encode(data);
        const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        const gec = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
        
        const connectionId = '12345678123456781234567812345678';
        const wsEndpoint = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&ConnectionId=${connectionId}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-143.0.3650.75`;
        
        const ws = new WebSocket(wsEndpoint);
        ws.onopen = () => {
          resolve('OPENED');
          ws.close();
        };
        ws.onerror = (e) => {
          resolve('ERROR');
        };
      } catch (err) {
        resolve('EXCEPTION: ' + err.message);
      }
    });
  });

  console.log("WebSocket connection result:", result);
  await browser.close();
})();
