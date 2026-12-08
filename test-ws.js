const ws = new WebSocket('wss://tts.macrochen-cn.workers.dev/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4');

ws.onopen = () => {
    console.log('Connected to CF Worker WS');
    const configMsg = `X-Timestamp:${new Date().toISOString()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataOptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}`;
    ws.send(configMsg);
    
    const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-CN"><voice name="zh-CN-XiaoxiaoNeural"><prosody rate="0%">测试</prosody></voice></speak>`;
    const ssmlMsg = `X-RequestId:12345678\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${new Date().toISOString()}Z\r\nPath:ssml\r\n\r\n${ssml}`;
    ws.send(ssmlMsg);
};

ws.onmessage = (event) => {
    const data = event.data;
    console.log('Received:', typeof data === 'string' ? data : 'Buffer of length ' + data.byteLength);
};

ws.onerror = (err) => {
    console.error('WS Error:', err);
};

ws.onclose = (event) => {
    console.log('WS Closed:', event.code, event.reason);
};
