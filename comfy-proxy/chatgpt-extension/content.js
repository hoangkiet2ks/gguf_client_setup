(() => {
  const rules = globalThis.ImageGenLibrary;
  if (!rules.isLibraryUrl(location.href) || window.top !== window) return;
  const host = document.createElement('div');
  host.id = 'imagegen-library-control';
  // Closed shadow root: page CSS/scripts cannot manipulate extension controls.
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `<style>
    :host { all: initial; position: fixed; right: 16px; bottom: 18px; z-index: 2147483647; font: 13px/1.5 system-ui,sans-serif; color-scheme: dark; }
    section { box-sizing: border-box; width: min(340px, calc(100vw - 32px)); padding: 14px; border: 1px solid #555; border-radius: 12px; color: #eceef2; background: #202124; box-shadow: 0 6px 28px #0006; }
    .row { display: flex; gap: 8px; align-items: center; } strong { flex: 1; } button { font: inherit; border: 1px solid #686b73; border-radius: 7px; padding: 7px 10px; cursor: pointer; background: #e2e6ed; color: #17181b; } button:disabled { opacity: .5; cursor: default; } button:focus-visible,input:focus-visible { outline: 2px solid #a3c4ff; outline-offset: 2px; } #save { width: 100%; margin: 10px 0; } #stop { background: #40292b; color: #ffd9d9; } label { display: block; margin: 8px 0; } #status { margin: 8px 0 0; color: #c7cbd4; overflow-wrap: anywhere; } small { display: block; color: #aeb4c0; margin-top: 6px; }
  </style><section aria-label="Lưu Thư viện vào ImageGen"><div class="row"><strong>ImageGen</strong><button id="options" type="button">Cấu hình</button><button id="stop" type="button" disabled>Dừng</button></div><label><input id="scroll" type="checkbox"> Cuộn hết thư viện trong lượt này</label><label><input id="stopdup" type="checkbox" checked> Dừng khi gặp ảnh đã lưu (bỏ tick nếu đang sao lưu dở lần đầu)</label><button id="save" type="button">Lưu ảnh mới vào ImageGen</button><p id="status" role="status" aria-live="polite">Chỉ chạy khi bạn bấm. Mặc định chỉ lấy ảnh đã tải trong trang.</p><small>Không chạy nền. Ẩn tab hoặc rời Thư viện sẽ dừng.</small></section>`;
  document.documentElement.append(host);
  const byId = id => shadow.getElementById(id);
  const status = text => { byId('status').textContent = text; };
  let active = null;
  async function message(value) {
    let result;
    try { result = await chrome.runtime.sendMessage(value); }
    catch { throw new Error('Extension đã được tải lại hoặc không phản hồi. Tải lại tab Thư viện rồi tự bấm lại.'); }
    if (!result?.ok) throw new Error(result?.error || 'Không nhận được phản hồi từ extension.');
    return result;
  }
  function assertActive(run) {
    if (run.controller.signal.aborted) throw new DOMException('Stopped', 'AbortError');
    if (document.visibilityState === 'hidden' || !rules.isLibraryUrl(location.href)) {
      stop(); throw new DOMException('Stopped', 'AbortError');
    }
  }
  function stop() {
    if (!active || active.controller.signal.aborted) return;
    active.controller.abort();
    if (active.runId) void message({ type: 'STOP', runId: active.runId }).catch(() => {});
    status(`Đã yêu cầu dừng. ${active.saved} ảnh đã lưu/được xác nhận. Một yêu cầu đã gửi có thể đã được backend lưu; lần sau sẽ kiểm tra trùng.`);
  }
  function delay(ms, run) {
    assertActive(run);
    return new Promise((resolve, reject) => {
      const done = () => { run.controller.signal.removeEventListener('abort', abort); resolve(); };
      const timer = setTimeout(done, ms);
      const abort = () => { clearTimeout(timer); reject(new DOMException('Stopped', 'AbortError')); };
      run.controller.signal.addEventListener('abort', abort, { once: true });
    });
  }
  // Lấy theo src (extension tự tải lại ảnh từ URL), không bắt buộc ảnh đã hiện xong trên trang.
  function loadedImages() {
    return [...document.querySelectorAll(rules.SELECTORS.images)].filter(image => {
      const style = getComputedStyle(image);
      return Boolean(image.currentSrc || image.getAttribute('src')) && style.display !== 'none';
    });
  }
  // Sau mỗi lần cuộn: chờ trang gắn ảnh mới và tải xong (tối thiểu 2,1 s, tối đa 14 s; ổn định 2,6 s mới đi tiếp).
  async function settle(run) {
    const started = Date.now();
    await delay(2100, run); // mạng yếu: chậm 1,75 lần so với ban đầu
    let last = -1, stableSince = Date.now();
    while (Date.now() - started < 14000) {
      const images = loadedImages().filter(image => rules.parseImageUrl(image.currentSrc || image.src));
      const pending = images.filter(image => !image.complete).length;
      if (images.length !== last) { last = images.length; stableSince = Date.now(); }
      if (!pending && Date.now() - stableSince >= 2625) return;
      await delay(300, run);
    }
  }
  function scrollContainer(images) {
    for (let element = images[0]?.parentElement; element && element !== document.body; element = element.parentElement) {
      if (element.scrollHeight > element.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(element).overflowY)) return element;
    }
    return document.scrollingElement;
  }
  // Lưu dần: mỗi bước cuộn tìm được ảnh mới thì gửi ngay (onNew), nên bấm Dừng vẫn giữ những ảnh đã lưu.
  async function gather(run, autoScroll, onNew) {
    const found = new Map();
    let idle = 0;
    if (autoScroll) {
      const scroller = scrollContainer(loadedImages().filter(image => rules.parseImageUrl(image.currentSrc || image.src)));
      scroller?.scrollTo({ top: 0, behavior: 'instant' });
      await settle(run);
    }
    for (let step = 0; step < (autoScroll ? 1000 : 1); step++) {
      assertActive(run);
      const images = loadedImages().filter(image => rules.parseImageUrl(image.currentSrc || image.src));
      const before = found.size;
      const fresh = [];
      for (const item of rules.collectImages(images.map(image => image.currentSrc || image.src))) {
        if (!found.has(item.id)) fresh.push(item);
        found.set(item.id, item);
        if (found.size >= rules.MAX_IMAGES) break;
      }
      if (fresh.length && await onNew(fresh, found.size) === 'stop') break;
      status(`Đã thấy ${found.size} ảnh${autoScroll ? ' · đang cuộn (có thể bấm Dừng)' : ''}.`);
      if (!autoScroll || found.size >= rules.MAX_IMAGES) break;
      const scroller = scrollContainer(images);
      if (!scroller) break;
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      idle = atEnd && before === found.size ? idle + 1 : 0;
      if (idle >= 3) break;
      scroller.scrollBy({ top: Math.max(300, scroller.clientHeight * 0.6), behavior: 'instant' });
      await settle(run);
    }
    return [...found.values()].slice(0, rules.MAX_IMAGES);
  }
  async function imagePayload(item, run) {
    assertActive(run);
    const parsed = rules.parseImageUrl(item.url);
    if (!parsed || parsed.id !== item.id) throw new Error('Nguồn ảnh đã thay đổi; đã dừng.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    run.controller.signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 35000);
    try {
      // Ảnh của Thư viện chuyển hướng (cùng origin chatgpt.com) tới nội dung thật, giống khi thẻ <img> tải; chỉ chấp nhận đích cùng origin.
      const response = await fetch(parsed.url, { credentials: 'include', cache: 'force-cache', redirect: 'follow', signal: controller.signal });
      if (new URL(response.url).origin !== 'https://chatgpt.com') throw new Error('Ảnh chuyển hướng ra ngoài chatgpt.com; đã dừng.');
      if (!response.ok) throw new Error('Không lấy được ảnh đang hiển thị. Kiểm tra đăng nhập hoặc tải lại Thư viện rồi tự bấm lại.');
      const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!rules.MIME_TYPES.includes(mime)) throw new Error('Ảnh không phải PNG/JPEG/WebP; có thể ChatGPT đã đổi cách trả ảnh.');
      if (Number(response.headers.get('content-length')) > rules.MAX_IMAGE_BYTES) throw new Error('Ảnh vượt giới hạn 20 MB của extension.');
      const reader = response.body.getReader();
      const chunks = [];
      let bytes = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > rules.MAX_IMAGE_BYTES) throw new Error('Ảnh vượt giới hạn 20 MB của extension.');
          chunks.push(chunk.value);
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      assertActive(run);
      const blob = new Blob(chunks, { type: mime });
      const base64 = await new Promise((resolve, reject) => {
        const fileReader = new FileReader();
        const cancel = () => fileReader.abort();
        run.controller.signal.addEventListener('abort', cancel, { once: true });
        fileReader.onload = () => resolve(fileReader.result.split(',')[1]);
        fileReader.onerror = () => reject(new Error('Không đọc được ảnh.'));
        fileReader.onabort = () => reject(new DOMException('Stopped', 'AbortError'));
        fileReader.onloadend = () => run.controller.signal.removeEventListener('abort', cancel);
        fileReader.readAsDataURL(blob);
      });
      return { mime, base64 };
    } catch (error) {
      if (run.controller.signal.aborted) throw new DOMException('Stopped', 'AbortError');
      if (error.name === 'AbortError' || error instanceof TypeError) throw new Error('Tải ảnh bị gián đoạn/chuyển hướng hoặc quá 20 giây. Đã dừng, không tự thử lại.');
      throw error;
    } finally { clearTimeout(timer); run.controller.signal.removeEventListener('abort', abort); }
  }
  byId('save').addEventListener('click', async event => {
    if (!event.isTrusted || active) return;
    const run = { controller: new AbortController(), runId: null, saved: 0, skipped: 0 };
    active = run;
    byId('save').disabled = true; byId('stop').disabled = false; byId('scroll').disabled = true; byId('stopdup').disabled = true;
    try {
      assertActive(run);
      await message({ type: 'CHECK' });
      run.runId = (await message({ type: 'START' })).runId;
      let seen = 0, previousId = null;
      const stopAtDuplicate = byId('stopdup').checked;
      // Đi đúng thứ tự Thư viện (mới nhất trước). Gửi kèm `after` = ảnh đứng ngay trước để Kho ảnh giữ cùng thứ tự.
      const saveItems = async (newItems, total) => { seen = total; for (let offset = 0; offset < newItems.length; offset += 100) {
        assertActive(run);
        const batch = newItems.slice(offset, offset + 100);
        const result = await message({ type: 'MISSING', runId: run.runId, ids: batch.map(item => item.id) });
        const missing = new Set(rules.missingIds(batch.map(item => item.id), result));
        for (const item of batch) {
          if (!missing.has(item.id)) {
            run.skipped++;
            if (stopAtDuplicate) { run.reachedSaved = true; return 'stop'; }
            previousId = item.id;
            continue;
          }
          await delay(615, run);
          status(`Đang lưu · ${run.saved} ảnh mới · ${run.skipped} ảnh trùng · ${seen} ảnh đã thấy (bấm Dừng vẫn giữ ảnh đã lưu).`);
          const payload = await imagePayload(item, run);
          assertActive(run);
          const upload = await message({ type: 'UPLOAD', runId: run.runId, id: item.id, after: previousId, ...payload });
          if (upload.duplicate) run.skipped++; else run.saved++;
          previousId = item.id;
        }
      } };
      const items = await gather(run, byId('scroll').checked, saveItems);
      if (!items.length) throw new Error('Không tìm thấy ảnh. Có thể ChatGPT đã đổi giao diện. Chờ ảnh tải xong hoặc cuộn tới ảnh rồi thử lại.');
      assertActive(run);
      if (run.reachedSaved) { status(run.saved ? `Xong: ${run.saved} ảnh mới. Đã gặp ảnh lưu từ trước nên dừng. Xem Kho ảnh › Ảnh ChatGPT.` : 'Không có ảnh mới (ảnh mới nhất đã được lưu từ trước).'); return; }
      status(`Xong: ${run.saved} ảnh mới, ${run.skipped} ảnh trùng. Xem Kho ảnh › Ảnh ChatGPT.${items.length === rules.MAX_IMAGES ? ' Đã đạt giới hạn 5.000 ảnh/lượt.' : ''}`);
    } catch (error) {
      if (error.name === 'AbortError') status(`Đã dừng. Đã lưu ${run.saved} ảnh mới (${run.skipped} ảnh trùng). Bấm lại lần sau sẽ chỉ lấy ảnh còn thiếu.`);
      else status(`${error.message} Đã xác nhận lưu ${run.saved} ảnh; không tự thử lại.`);
    } finally {
      if (run.runId) void message({ type: 'END', runId: run.runId }).catch(() => {});
      active = null;
      byId('save').disabled = false; byId('stop').disabled = true; byId('scroll').disabled = false; byId('stopdup').disabled = false;
    }
  });
  byId('stop').addEventListener('click', event => { if (event.isTrusted) stop(); });
  byId('options').addEventListener('click', event => { if (event.isTrusted) void message({ type: 'OPEN_OPTIONS' }).catch(error => status(error.message)); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') stop(); });
  window.addEventListener('pagehide', stop);
  // Route visibility only, NOT an image/background scanner. ChatGPT uses SPA navigation.
  const routeObserver = new MutationObserver(() => {
    const inLibrary = rules.isLibraryUrl(location.href);
    host.hidden = !inLibrary;
    if (!inLibrary && active) stop();
  });
  routeObserver.observe(document.body, { childList: true, subtree: true });
})();
