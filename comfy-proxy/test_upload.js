const http = require('http');
const fs = require('fs');
const path = require('path');

const imagePath = 'H:\\AI_Backup\\ComfyUI_windows_portable\\ComfyUI\\input\\(16).jpg';
const fileName = path.basename(imagePath);
const fileData = fs.readFileSync(imagePath);

const boundary = '----FormBoundary7MA4YWxkTrZu0gW';
const CRLF = '\r\n';

const bodyParts = [
  `--${boundary}${CRLF}Content-Disposition: form-data; name="image"; filename="${fileName}"${CRLF}Content-Type: image/jpeg${CRLF}${CRLF}`,
  fileData,
  `${CRLF}--${boundary}${CRLF}Content-Disposition: form-data; name="prompt"${CRLF}${CRLF}test`,
  `${CRLF}--${boundary}${CRLF}Content-Disposition: form-data; name="denoise"${CRLF}${CRLF}0.7`,
  `${CRLF}--${boundary}${CRLF}Content-Disposition: form-data; name="steps"${CRLF}${CRLF}1`,
  `${CRLF}--${boundary}--${CRLF}`,
];

const body = Buffer.concat([
  Buffer.from(bodyParts[0], 'utf8'),
  bodyParts[1],
  Buffer.from(bodyParts.slice(2).join(''), 'utf8'),
]);

const options = {
  hostname: 'localhost',
  port: 3000,
  path: '/api/edit',
  method: 'POST',
  headers: {
    'Content-Type': `multipart/form-data; boundary=${boundary}`,
    'Content-Length': body.length,
    'X-Source': 'app',
  },
};

console.log('Sending request to proxy...');
const req = http.request(options, (res) => {
  console.log(`Status: ${res.statusCode}`);
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => {
    const data = Buffer.concat(chunks);
    if (res.statusCode === 200 && res.headers['content-type']?.startsWith('image/')) {
      fs.writeFileSync('H:\\AI_Backup\\test_output.png', data);
      console.log('Image saved! Check test_output.png');
    } else {
      console.log('Response:', data.toString('utf8').substring(0, 500));
    }
  });
});

req.on('error', (e) => console.error('Error:', e.message));
req.setTimeout(60000, () => { console.log('Timeout!'); req.destroy(); });
req.write(body);
req.end();
