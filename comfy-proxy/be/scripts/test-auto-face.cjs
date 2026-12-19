// Real local-app smoke test. Requires explicit source and reference file paths.
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
(async () => {
  const [source, reference] = process.argv.slice(2);
  if (!source || !reference) throw new Error('Provide source and reference image paths');
  const { buildFaceUncoverPrompt } = await import(pathToFileURL(path.join(__dirname,'../../fe/src/pages/face-uncover/faceUncover.mjs')));
  const form = new FormData();
  form.append('image', new Blob([fs.readFileSync(source)]), path.basename(source));
  form.append('face_reference', new Blob([fs.readFileSync(reference)]), path.basename(reference));
  const id = `auto-face-test-${Date.now()}`;
  for (const [key,value] of Object.entries({edit_mode:'uncover-face',denoise:'.72',steps:'4',seed:'639736772',preserve_face:'false',client_job_id:id,
    prompt:buildFaceUncoverPrompt('Xoá điện thoại, dựng mặt theo ảnh tham chiếu, giữ tay và nền.',true)})) form.append(key,value);
  const start = Date.now();
  const response = await fetch('http://127.0.0.1:5174/api/edit?async=1',{method:'POST',headers:{'X-Source':'app'},body:form});
  const job = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(job));
  console.log(JSON.stringify(job));
  for (let i=0;i<120;i++) {
    await new Promise(resolve=>setTimeout(resolve,5000));
    const current=await(await fetch(`http://127.0.0.1:5174/api/jobs/${id}`)).json();
    if (['completed','failed'].includes(current.status)) {
      console.log(JSON.stringify({...current,totalSeconds:(Date.now()-start)/1000}));
      if (current.status==='failed') process.exitCode=1;
      return;
    }
  }
  throw new Error('Test timed out; the server job may still be running. Do not submit a duplicate.');
})().catch(error=>{console.error(error);process.exitCode=1;});
