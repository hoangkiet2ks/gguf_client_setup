// Serialize admission across the four workflows. Never enqueue behind another GPU job.
function singleJob(client, prepare) {
  let submitting = false;
  const busy = () => Object.assign(new Error('Máy AI đang xử lý ảnh khác. Vui lòng đợi lượt này hoàn tất.'), { status: 409, busy: true });
  return {
    get: client.get.bind(client),
    async post(route, body, options) {
      if (submitting) throw busy();
      submitting = true;
      try {
        const { data } = await client.get('/queue').catch(() => {
          throw Object.assign(new Error('Chưa kết nối được ComfyUI.'), { busy: true, status: 503 });
        });
        if (data.queue_running?.length !== 0 || data.queue_pending?.length !== 0) throw busy();
        const payload = prepare && route === '/prompt' ? await prepare(body) : body;
        return await client.post(route, payload, options);
      } finally { submitting = false; }
    },
  };
}
module.exports = { singleJob };
