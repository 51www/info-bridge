(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);

  /* ==================== 通用工具 ==================== */

  async function api(method, url, body) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (body instanceof FormData) {
      opts.body = body;
    } else if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    let json = null;
    try { json = await res.json(); } catch {}
    if (res.status === 401) {
      location.href = '/login';
      throw new Error('登录已失效，请重新登录');
    }
    if (!json || !json.ok) throw new Error((json && json.error && json.error.message) || `请求失败（${res.status}）`);
    return json.data;
  }

  /** 创建 DOM 元素：h('div', { class: 'x', onClick: fn }, child1, 'text') */
  function h(tag, props, ...kids) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k in node && k !== 'list' && k !== 'type') node[k] = v;
        else node.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      node.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
    }
    return node;
  }

  function debounce(fn, wait = 300) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), wait);
    };
  }

  let toastTimer = null;
  function toast(msg, isError) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, 2600);
  }

  /** 按钮异步态：执行期间禁用，避免重复提交 */
  async function withBusy(btn, fn) {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      return await fn();
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }

  /* ==================== 弹窗 / 侧滑面板 ==================== */

  /** 居中弹窗：返回 { close, modal } */
  function openModal(opts) {
    const overlay = h('div', { class: 'modal-overlay' });
    const titleId = 'modal-title-' + Math.random().toString(36).slice(2, 8);
    const modal = h('div', {
      class: 'modal' + (opts.size ? ' modal-' + opts.size : ''),
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      tabindex: '-1',
    });
    return mountOverlay(overlay, modal, opts, titleId, {
      headClass: 'modal-head', bodyClass: 'modal-body', footClass: 'modal-foot', closeClass: 'modal-close',
    });
  }

  /** 右侧详情面板（Drawer） */
  function openPanel(opts) {
    const overlay = h('div', { class: 'panel-overlay' });
    const titleId = 'panel-title-' + Math.random().toString(36).slice(2, 8);
    const panel = h('aside', {
      class: 'panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': titleId,
      tabindex: '-1',
    });
    return mountOverlay(overlay, panel, opts, titleId, {
      headClass: 'panel-head', bodyClass: 'panel-body', footClass: 'panel-foot', closeClass: 'modal-close',
      closeButton: true,
    });
  }

  function mountOverlay(overlay, dialog, opts, titleId, cls) {
    const prevFocus = document.activeElement;
    const close = () => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus({ preventScroll: true });
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };

    dialog.appendChild(h('div', { class: cls.headClass },
      h('h3', { id: titleId }, opts.title),
      h('button', { class: cls.closeClass, type: 'button', title: '关闭', 'aria-label': '关闭', onClick: close }, '×')
    ));
    if (opts.body) dialog.appendChild(h('div', { class: cls.bodyClass }, opts.body));
    if (opts.footer) dialog.appendChild(h('div', { class: cls.footClass }, opts.footer));

    // 弹窗内输入框按回车 = 点主按钮提交
    dialog.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const t = e.target;
      if (!t || t.tagName !== 'INPUT') return;
      const footer = dialog.querySelector('.' + cls.footClass);
      const primary = footer && footer.querySelector('.btn-primary');
      if (primary && !primary.disabled) { e.preventDefault(); primary.click(); }
    });

    overlay.appendChild(dialog);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', onKey);
    $('#modal-root').appendChild(overlay);
    return { close, modal: dialog, overlay };
  }

  function confirmDialog(title, message, confirmText = '确认删除') {
    return new Promise((resolve) => {
      const cancelBtn = h('button', { class: 'btn', type: 'button' }, '取消');
      const okBtn = h('button', { class: 'btn btn-danger', type: 'button' }, confirmText);
      const m = openModal({
        title,
        size: 'sm',
        body: h('div', { style: 'color:#334155;line-height:1.7' }, message),
        footer: [cancelBtn, okBtn],
      });
      cancelBtn.addEventListener('click', () => { m.close(); resolve(false); });
      okBtn.addEventListener('click', () => { m.close(); resolve(true); });
      cancelBtn.focus();
    });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch {}
      ta.remove();
      return ok;
    }
  }

  /* ==================== 展示工具 ==================== */

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function fullUrl(url) {
    if (!url) return '';
    return /^https?:\/\//i.test(url) ? url : location.origin + (url.startsWith('/') ? url : '/' + url);
  }

  function statusBadge(status) {
    const map = { '待处理': 'badge-pending', '处理中': 'badge-progress', '已完成': 'badge-done', '已忽略': 'badge-ignored' };
    return h('span', { class: 'badge ' + (map[status] || ''), title: status }, status || '—');
  }

  function setText(sel, text) {
    const el = $(sel);
    if (el) el.textContent = text;
  }

  const ICON_EMPTY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>';

  function emptyState(tbody, cols, title, hint) {
    tbody.innerHTML = '';
    const box = h('div', { class: 'empty-state' });
    box.insertAdjacentHTML('afterbegin', ICON_EMPTY);
    box.appendChild(h('div', { class: 'empty-title' }, title));
    if (hint) box.appendChild(h('div', { class: 'empty-hint' }, hint));
    tbody.appendChild(h('tr', null, h('td', { colspan: cols, class: 'empty' }, box)));
  }

  function renderPager(container, data, onPage) {
    container.innerHTML = '';
    const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));
    container.appendChild(h('span', null, `共 ${data.total} 条 · 第 ${data.page} / ${totalPages} 页`));
    const prev = h('button', { class: 'btn btn-sm', type: 'button', disabled: data.page <= 1, 'aria-label': '上一页', onClick: () => onPage(data.page - 1) }, '上一页');
    const next = h('button', { class: 'btn btn-sm', type: 'button', disabled: data.page >= totalPages, 'aria-label': '下一页', onClick: () => onPage(data.page + 1) }, '下一页');
    container.appendChild(h('div', { class: 'pager-btns' }, prev, next));
  }

  /* ==================== 移动端导航抽屉 ==================== */

  function initNav() {
    const btn = $('#nav-toggle');
    const scrim = $('#sidebar-scrim');
    if (!btn) return;
    const setOpen = (open) => {
      document.body.classList.toggle('sidebar-open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-label', open ? '关闭导航' : '打开导航');
    };
    btn.addEventListener('click', () => setOpen(!document.body.classList.contains('sidebar-open')));
    scrim.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.body.classList.contains('sidebar-open')) setOpen(false);
    });
  }

  /* ==================== 消息管理 ==================== */

  function initMessages() {
    const state = { page: 1, pageSize: 20, q: '', status: '', source: '' };
    const tbody = $('#msg-tbody');
    const pager = $('#msg-pager');

    async function loadStats() {
      try {
        const s = await api('GET', '/api/stats');
        const count = (st) => { const x = s.messages.byStatus.find((b) => b.status === st); return x ? x.c : 0; };
        setText('#stat-msg-total', s.messages.total);
        setText('#stat-msg-pending', count('待处理'));
        setText('#stat-msg-progress', count('处理中'));
        setText('#stat-msg-done', count('已完成'));
      } catch {}
    }

    async function load() {
      const params = new URLSearchParams({ page: state.page, pageSize: state.pageSize });
      if (state.q) params.set('q', state.q);
      if (state.status) params.set('status', state.status);
      if (state.source) params.set('source', state.source);
      try {
        const data = await api('GET', '/api/messages?' + params.toString());
        render(data);
      } catch (e) {
        emptyState(tbody, 9, '加载失败', e.message);
      }
      loadStats();
    }

    function render(data) {
      tbody.innerHTML = '';
      const filtered = !!(state.q || state.status || state.source);
      if (!data.items.length) {
        emptyState(tbody, 9,
          filtered ? '没有符合条件的消息' : '还没有消息',
          filtered ? '调整筛选条件，或点击「重置筛选」查看全部' : '点击右上角「新建消息」，或由 Agent 通过接口写入');
        pager.innerHTML = '';
        return;
      }
      for (const row of data.items) {
        const tr = h('tr', null,
          h('td', { class: 'cell-mono' }, '#' + row.id),
          h('td', { title: row.source }, row.source || h('span', { class: 'cell-empty' }, '—')),
          h('td', { class: 'cell-strong', title: row.title }, row.title),
          h('td', { class: 'cell-content', title: row.content }, row.content || h('span', { class: 'cell-empty' }, '—')),
          h('td', null, statusBadge(row.status)),
          h('td', { class: 'cell-muted', title: row.note }, row.note || h('span', { class: 'cell-empty' }, '—')),
          h('td', { class: 'cell-time' }, row.created_at),
          h('td', { class: 'cell-time' }, row.updated_at),
          h('td', { class: 'col-ops-cell' }, h('div', { class: 'ops' },
            h('button', { class: 'op-btn', type: 'button', onClick: () => viewMessage(row) }, '查看'),
            h('button', { class: 'op-btn', type: 'button', onClick: () => openMessageForm(row) }, '编辑'),
            h('button', { class: 'op-btn danger', type: 'button', onClick: () => deleteMessage(row) }, '删除')
          ))
        );
        tbody.appendChild(tr);
      }
      renderPager(pager, data, (p) => { state.page = p; load(); });
    }

    function viewMessage(row) {
      const meta = h('dl', { class: 'kv' },
        h('dt', null, '消息 ID'), h('dd', null, '#' + row.id),
        h('dt', null, '来源'), h('dd', null, row.source || '—'),
        h('dt', null, '标题'), h('dd', null, row.title),
        h('dt', null, '状态'), h('dd', null, statusBadge(row.status)),
        h('dt', null, '备注'), h('dd', null, row.note || '—'),
        h('dt', null, '创建时间'), h('dd', null, row.created_at),
        h('dt', null, '更新时间'), h('dd', null, row.updated_at)
      );
      const content = h('div', { class: 'panel-content' }, row.content || '（空）');
      const copyBtn = h('button', {
        class: 'btn btn-sm', type: 'button',
        onClick: async () => {
          const ok = await copyText(row.content || '');
          toast(ok ? '消息内容已复制' : '复制失败，请手动复制', !ok);
        },
      }, '复制内容');
      const p = openPanel({
        title: `消息详情 #${row.id}`,
        body: [
          meta,
          h('div', null, h('div', { class: 'panel-section-title' }, '消息内容'), content),
        ],
        footer: [
          copyBtn,
          h('button', { class: 'btn', type: 'button', onClick: () => p.close() }, '关闭'),
        ],
      });
    }

    function openMessageForm(existing) {
      const isEdit = !!existing;
      const fSource = h('input', { type: 'text', maxLength: 100, placeholder: '如：公众号Agent / 素材Agent', value: existing ? existing.source : '' });
      const fTitle = h('input', { type: 'text', maxLength: 100, placeholder: '消息标题（必填）', value: existing ? existing.title : '' });
      const fStatus = h('input', { type: 'text', maxLength: 100, placeholder: '待处理 / 处理中 / 已完成 / 已忽略', value: existing ? existing.status : '待处理', list: 'msg-status-list' });
      const fNote = h('input', { type: 'text', maxLength: 100, placeholder: '备注（选填）', value: existing ? existing.note : '' });
      const fContent = h('textarea', { placeholder: '消息内容（纯文本，可多行）' });
      fContent.value = existing ? existing.content : '';

      const datalist = h('datalist', { id: 'msg-status-list' },
        ['待处理', '处理中', '已完成', '已忽略'].map((s) => h('option', { value: s }))
      );

      const errBox = h('div', { class: 'alert alert-error', role: 'alert', style: 'display:none' });
      let m;
      const submitBtn = h('button', { class: 'btn btn-primary', type: 'button' }, isEdit ? '保存' : '创建');
      const submit = () => withBusy(submitBtn, async () => {
        const payload = {
          source: fSource.value.trim(),
          title: fTitle.value.trim(),
          content: fContent.value,
          status: fStatus.value.trim() || '待处理',
          note: fNote.value.trim(),
        };
        if (!payload.title) { errBox.textContent = '请填写标题'; errBox.style.display = ''; fTitle.focus(); return; }
        try {
          if (isEdit) await api('PUT', '/api/messages/' + existing.id, payload);
          else await api('POST', '/api/messages', payload);
          m.close();
          toast(isEdit ? '消息已更新' : '消息已创建');
          load();
        } catch (e) {
          errBox.textContent = e.message;
          errBox.style.display = '';
        }
      });

      const body = h('div', { class: 'form' },
        h('div', { class: 'form-grid' },
          h('label', { class: 'field' }, h('span', null, '来源'), fSource),
          h('label', { class: 'field' }, h('span', null, '状态'), fStatus)
        ),
        h('label', { class: 'field' }, h('span', null, '标题 ', h('em', { class: 'req' }, '*')), fTitle),
        h('label', { class: 'field' }, h('span', null, '消息内容'), fContent),
        h('label', { class: 'field' }, h('span', null, '备注'), fNote),
        datalist,
        errBox
      );

      m = openModal({
        title: isEdit ? `编辑消息 #${existing.id}` : '新建消息',
        body,
        footer: [
          h('button', { class: 'btn', type: 'button', onClick: () => m.close() }, '取消'),
          submitBtn,
        ],
      });
      submitBtn.addEventListener('click', submit);
      fTitle.focus();
    }

    async function deleteMessage(row) {
      const yes = await confirmDialog('删除消息', `确定删除消息 #${row.id}「${row.title}」吗？删除后不可恢复。`);
      if (!yes) return;
      try {
        await api('DELETE', '/api/messages/' + row.id);
        toast('消息已删除');
        load();
      } catch (e) { toast(e.message, true); }
    }

    const applyFilters = () => {
      state.q = $('#msg-q').value.trim();
      state.status = $('#msg-status').value;
      state.source = $('#msg-source').value.trim();
      state.page = 1;
      load();
    };

    $('#btn-new-message').addEventListener('click', () => openMessageForm(null));
    $('#msg-status').addEventListener('change', applyFilters);
    $('#msg-q').addEventListener('input', debounce(applyFilters, 300));
    $('#msg-source').addEventListener('input', debounce(applyFilters, 300));
    $('#msg-reset').addEventListener('click', () => {
      $('#msg-q').value = '';
      $('#msg-status').value = '';
      $('#msg-source').value = '';
      applyFilters();
    });

    load();
  }

  /* ==================== 文件管理 ==================== */

  function initFiles() {
    const state = { page: 1, pageSize: 20, q: '', source: '', appType: '', selected: new Set(), pageIds: [] };
    const tbody = $('#file-tbody');
    const pager = $('#file-pager');
    const checkAll = $('#file-check-all');
    const exportBtn = $('#btn-export-files');
    const exportCount = $('#file-selected-count');

    function updateExportState() {
      const n = state.selected.size;
      exportBtn.disabled = n === 0;
      exportCount.textContent = n ? `（${n}）` : '';
      if (checkAll) {
        const sel = state.pageIds.filter((id) => state.selected.has(id)).length;
        checkAll.checked = state.pageIds.length > 0 && sel === state.pageIds.length;
        checkAll.indeterminate = sel > 0 && sel < state.pageIds.length;
        checkAll.disabled = state.pageIds.length === 0;
      }
    }

    function toggleRow(id, checked) {
      if (checked) state.selected.add(id); else state.selected.delete(id);
      updateExportState();
    }

    checkAll.addEventListener('change', () => {
      for (const id of state.pageIds) {
        if (checkAll.checked) state.selected.add(id); else state.selected.delete(id);
      }
      tbody.querySelectorAll('input.row-check').forEach((cb) => { cb.checked = checkAll.checked; });
      updateExportState();
    });

    exportBtn.addEventListener('click', () => withBusy(exportBtn, async () => {
      const ids = [...state.selected];
      if (!ids.length) return;
      try {
        const res = await fetch('/api/files/export?ids=' + encodeURIComponent(ids.join(',')), { credentials: 'same-origin' });
        if (res.status === 401) { location.href = '/login'; return; }
        if (!res.ok) {
          let msg = `导出失败（${res.status}）`;
          try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch {}
          throw new Error(msg);
        }
        const blob = await res.blob();
        const cd = res.headers.get('Content-Disposition') || '';
        const m = /filename="([^"]+)"/.exec(cd);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = m ? m[1] : 'info-bridge-files.zip';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1500);
        toast(`已导出 ${ids.length} 个文件（zip）`);
      } catch (e) {
        toast(e.message, true);
      }
    }));

    async function loadStats() {
      try {
        const s = await api('GET', '/api/stats');
        setText('#stat-file-total', s.files.total);
        setText('#stat-file-uploaded', s.files.uploaded);
        setText('#stat-file-linked', s.files.linked);
        setText('#stat-file-size', formatSize(s.files.totalSize));
      } catch {}
    }

    async function load() {
      const params = new URLSearchParams({ page: state.page, pageSize: state.pageSize });
      if (state.q) params.set('q', state.q);
      if (state.source) params.set('source', state.source);
      if (state.appType) params.set('app_type', state.appType);
      try {
        const data = await api('GET', '/api/files?' + params.toString());
        render(data);
      } catch (e) {
        state.pageIds = [];
        emptyState(tbody, 10, '加载失败', e.message);
        updateExportState();
      }
      loadStats();
    }

    function render(data) {
      tbody.innerHTML = '';
      const filtered = !!(state.q || state.source || state.appType);
      state.pageIds = data.items.map((i) => i.id);
      if (!data.items.length) {
        emptyState(tbody, 10,
          filtered ? '没有符合条件的文件' : '还没有文件',
          filtered ? '调整筛选条件，或点击「重置筛选」查看全部' : '点击右上角「上传文件」或「登记外部链接」开始');
        pager.innerHTML = '';
        updateExportState();
        return;
      }
      for (const row of data.items) {
        const isLocal = row.url.startsWith('/d/');
        const sharePath = row.permalink || row.url;
        const href = fullUrl(sharePath);
        const linkLabel = row.permalink
          ? 'p/' + row.permalink.slice(3, 11) + '…'
          : isLocal ? row.url.replace(/^\/d\//, '').slice(0, 12) + '…' : row.url;
        const linkEl = h('a', { href, target: '_blank', rel: 'noopener', class: 'cell-mono', title: sharePath }, linkLabel);
        const tr = h('tr', null,
          h('td', { class: 'col-check-cell' }, h('input', {
            type: 'checkbox', class: 'row-check', checked: state.selected.has(row.id), 'aria-label': `选择文件 #${row.id}`,
            onChange: (e) => toggleRow(row.id, e.target.checked),
          })),
          h('td', { class: 'cell-mono' }, '#' + row.id),
          h('td', { title: row.source }, row.source || h('span', { class: 'cell-empty' }, '—')),
          h('td', { title: row.app_type }, row.app_type || h('span', { class: 'cell-empty' }, '—')),
          h('td', { class: 'cell-strong', title: row.title }, row.title),
          h('td', { class: 'cell-muted' }, formatSize(row.size)),
          h('td', { title: sharePath },
            h('div', { class: 'link-cell' },
              row.fixed ? h('span', { class: 'badge badge-fixed', title: '固定链接：替换文件后链接不变' }, '固定') : null,
              linkEl
            )
          ),
          h('td', { class: 'cell-time' }, row.created_at),
          h('td', { class: 'cell-time' }, row.updated_at),
          h('td', { class: 'col-ops-cell' }, h('div', { class: 'ops' },
            h('button', { class: 'op-btn', type: 'button', onClick: () => copyAndToast(href, row.permalink ? '固定链接已复制' : '链接已复制') }, '复制链接'),
            h('button', { class: 'op-btn', type: 'button', onClick: () => toggleFixed(row) }, row.fixed ? '取消固定' : '设为固定'),
            h('button', { class: 'op-btn', type: 'button', onClick: () => openFileEdit(row) }, '编辑'),
            h('button', { class: 'op-btn danger', type: 'button', onClick: () => deleteFile(row) }, '删除')
          ))
        );
        tbody.appendChild(tr);
      }
      renderPager(pager, data, (p) => { state.page = p; load(); });
      updateExportState();
    }

    async function copyAndToast(text, msg) {
      const ok = await copyText(text);
      toast(ok ? msg : '复制失败，请手动复制', !ok);
    }

    async function toggleFixed(row) {
      if (row.fixed) {
        const yes = await confirmDialog(
          '取消固定链接',
          `取消后，文件 #${row.id}「${row.title}」的固定链接将立即失效（404），恢复为普通链接。确定吗？`,
          '取消固定'
        );
        if (!yes) return;
      }
      try {
        const updated = await api('PATCH', '/api/files/' + row.id, { fixed: !row.fixed });
        toast(updated.fixed ? '已设为固定链接，替换文件后链接不变' : '已取消固定链接');
        load();
      } catch (e) { toast(e.message, true); }
    }

    function openUpload() {
      const fFile = h('input', { type: 'file' });
      const fSource = h('input', { type: 'text', maxLength: 100, placeholder: '如：公众号Agent / 素材Agent（选填）' });
      const fAppType = h('input', { type: 'text', maxLength: 100, placeholder: '如：公众号 / 飞书 / 内部系统（选填）' });
      const fTitle = h('input', { type: 'text', maxLength: 100, placeholder: '留空则使用文件名' });
      const errBox = h('div', { class: 'alert alert-error', role: 'alert', style: 'display:none' });
      let m;
      const submitBtn = h('button', { class: 'btn btn-primary', type: 'button' }, '上传');
      const submit = () => withBusy(submitBtn, async () => {
        if (!fFile.files.length) { errBox.textContent = '请选择要上传的文件'; errBox.style.display = ''; return; }
        const fd = new FormData();
        fd.append('file', fFile.files[0]);
        if (fTitle.value.trim()) fd.append('title', fTitle.value.trim());
        if (fSource.value.trim()) fd.append('source', fSource.value.trim());
        if (fAppType.value.trim()) fd.append('app_type', fAppType.value.trim());
        try {
          await api('POST', '/api/files', fd);
          m.close();
          toast('上传成功，已生成下载链接');
          load();
        } catch (e) {
          errBox.textContent = e.message;
          errBox.style.display = '';
        }
      });
      m = openModal({
        title: '上传文件',
        body: h('div', { class: 'form' },
          h('label', { class: 'field' }, h('span', null, '选择文件 ', h('em', { class: 'req' }, '*')), fFile),
          h('div', { class: 'form-grid' },
            h('label', { class: 'field' }, h('span', null, '应用类型 ', h('span', { class: 'field-hint' }, '选填，最多 100 字')), fAppType),
            h('label', { class: 'field' }, h('span', null, '来源 ', h('span', { class: 'field-hint' }, '选填，最多 100 字')), fSource)
          ),
          h('label', { class: 'field' }, h('span', null, '标题 ', h('span', { class: 'field-hint' }, '留空默认取文件名')), fTitle),
          errBox
        ),
        footer: [
          h('button', { class: 'btn', type: 'button', onClick: () => m.close() }, '取消'),
          submitBtn,
        ],
      });
      submitBtn.addEventListener('click', submit);
    }

    function openLinkCreate() {
      const fTitle = h('input', { type: 'text', maxLength: 100, placeholder: '文件标题（必填）' });
      const fSource = h('input', { type: 'text', maxLength: 100, placeholder: '如：公众号Agent / 素材Agent（选填）' });
      const fAppType = h('input', { type: 'text', maxLength: 100, placeholder: '如：公众号 / 飞书 / 内部系统（选填）' });
      const fUrl = h('input', { type: 'url', maxLength: 1000, placeholder: 'https://… 外部文件链接' });
      const errBox = h('div', { class: 'alert alert-error', role: 'alert', style: 'display:none' });
      let m;
      const submitBtn = h('button', { class: 'btn btn-primary', type: 'button' }, '登记');
      const submit = () => withBusy(submitBtn, async () => {
        const payload = { title: fTitle.value.trim(), source: fSource.value.trim(), app_type: fAppType.value.trim(), url: fUrl.value.trim() };
        if (!payload.title) { errBox.textContent = '请填写标题'; errBox.style.display = ''; return; }
        if (!payload.url) { errBox.textContent = '请填写链接'; errBox.style.display = ''; return; }
        try {
          await api('POST', '/api/files', payload);
          m.close();
          toast('链接已登记');
          load();
        } catch (e) {
          errBox.textContent = e.message;
          errBox.style.display = '';
        }
      });
      m = openModal({
        title: '登记外部链接',
        body: h('div', { class: 'form' },
          h('div', { class: 'form-grid' },
            h('label', { class: 'field' }, h('span', null, '应用类型 ', h('span', { class: 'field-hint' }, '选填')), fAppType),
            h('label', { class: 'field' }, h('span', null, '来源 ', h('span', { class: 'field-hint' }, '选填')), fSource)
          ),
          h('label', { class: 'field' }, h('span', null, '标题 ', h('em', { class: 'req' }, '*')), fTitle),
          h('label', { class: 'field' }, h('span', null, '链接 ', h('em', { class: 'req' }, '*')), fUrl),
          errBox
        ),
        footer: [
          h('button', { class: 'btn', type: 'button', onClick: () => m.close() }, '取消'),
          submitBtn,
        ],
      });
      submitBtn.addEventListener('click', submit);
      fTitle.focus();
    }

    function openFileEdit(row) {
      const fTitle = h('input', { type: 'text', maxLength: 100, value: row.title });
      const fSource = h('input', { type: 'text', maxLength: 100, value: row.source || '', placeholder: '文件来源（选填）' });
      const fAppType = h('input', { type: 'text', maxLength: 100, value: row.app_type || '', placeholder: '应用类型（选填）' });
      const fUrl = h('input', { type: 'text', maxLength: 1000, value: row.url });
      const fFile = h('input', { type: 'file' });
      const fFixed = h('input', { type: 'checkbox', checked: !!row.fixed });
      const errBox = h('div', { class: 'alert alert-error', role: 'alert', style: 'display:none' });
      let m;
      const submitBtn = h('button', { class: 'btn btn-primary', type: 'button' }, '保存');
      const submit = () => withBusy(submitBtn, async () => {
        if (!fTitle.value.trim()) { errBox.textContent = '标题不能为空'; errBox.style.display = ''; return; }
        const fd = new FormData();
        fd.append('title', fTitle.value.trim());
        fd.append('source', fSource.value.trim());
        fd.append('app_type', fAppType.value.trim());
        fd.append('fixed', fFixed.checked ? '1' : '0');
        if (fFile.files.length) {
          fd.append('file', fFile.files[0]);
        } else {
          if (!fUrl.value.trim()) { errBox.textContent = '链接不能为空'; errBox.style.display = ''; return; }
          fd.append('url', fUrl.value.trim());
        }
        try {
          await api('PUT', '/api/files/' + row.id, fd);
          m.close();
          toast('文件已更新');
          load();
        } catch (e) {
          errBox.textContent = e.message;
          errBox.style.display = '';
        }
      });
      m = openModal({
        title: `编辑文件 #${row.id}`,
        body: h('div', { class: 'form' },
          h('div', { class: 'form-grid' },
            h('label', { class: 'field' }, h('span', null, '标题 ', h('em', { class: 'req' }, '*')), fTitle),
            h('label', { class: 'field' }, h('span', null, '来源'), fSource)
          ),
          h('label', { class: 'field' }, h('span', null, '应用类型'), fAppType),
          h('label', { class: 'field' }, h('span', null, '链接'), fUrl),
          h('label', { class: 'field' }, h('span', null, '替换文件 ', h('span', { class: 'field-hint' }, '选填；选择新文件后将替换原文件并自动更新大小与普通链接（固定链接不受影响）')), fFile),
          h('label', { class: 'field' },
            h('span', { class: 'checkbox-line' }, fFixed, '设为固定链接'),
            h('span', { class: 'field-hint' },
              row.fixed
                ? `当前固定链接：${row.permalink}（替换文件、改成外链后仍不变）`
                : '勾选后生成固定链接 /p/<随机串>；之后替换文件或改成外链，链接都不变'
            )
          ),
          errBox
        ),
        footer: [
          h('button', { class: 'btn', type: 'button', onClick: () => m.close() }, '取消'),
          submitBtn,
        ],
      });
      submitBtn.addEventListener('click', submit);
    }

    async function deleteFile(row) {
      const yes = await confirmDialog('删除文件', `确定删除文件 #${row.id}「${row.title}」吗？${row.url.startsWith('/d/') ? '已上传的文件本体也会一并删除。' : ''}${row.fixed ? '固定链接也会立即失效。' : ''}`);
      if (!yes) return;
      try {
        await api('DELETE', '/api/files/' + row.id);
        state.selected.delete(row.id);
        toast('文件已删除');
        load();
      } catch (e) { toast(e.message, true); }
    }

    const applyFilters = () => {
      state.q = $('#file-q').value.trim();
      state.source = $('#file-source').value.trim();
      state.appType = $('#file-app-type').value.trim();
      state.page = 1;
      load();
    };

    $('#btn-upload-file').addEventListener('click', openUpload);
    $('#btn-new-link').addEventListener('click', openLinkCreate);
    $('#file-q').addEventListener('input', debounce(applyFilters, 300));
    $('#file-source').addEventListener('input', debounce(applyFilters, 300));
    $('#file-app-type').addEventListener('input', debounce(applyFilters, 300));
    $('#file-reset').addEventListener('click', () => {
      $('#file-q').value = '';
      $('#file-source').value = '';
      $('#file-app-type').value = '';
      applyFilters();
    });

    load();
  }

  /* ==================== API Key 管理 ==================== */

  function initApiKeys() {
    const tbody = $('#key-tbody');

    async function load() {
      try {
        const rows = await api('GET', '/api/apikeys');
        render(rows);
      } catch (e) {
        emptyState(tbody, 7, '加载失败', e.message);
      }
    }

    function render(rows) {
      tbody.innerHTML = '';
      if (!rows.length) {
        emptyState(tbody, 7, '还没有 API Key', '点击右上角「创建 API Key」，为每个 Agent 单独发放一个');
        return;
      }
      for (const row of rows) {
        const tr = h('tr', null,
          h('td', { class: 'cell-mono' }, '#' + row.id),
          h('td', { class: 'cell-strong', title: row.name }, row.name),
          h('td', { class: 'cell-mono' }, row.key_prefix + '…'),
          h('td', null, h('span', { class: 'badge ' + (row.enabled ? 'badge-on' : 'badge-off') }, row.enabled ? '启用中' : '已停用')),
          h('td', { class: 'cell-time' }, row.last_used_at || '—'),
          h('td', { class: 'cell-time' }, row.created_at),
          h('td', { class: 'col-ops-cell' }, h('div', { class: 'ops' },
            h('button', { class: 'op-btn', type: 'button', onClick: () => toggleKey(row) }, row.enabled ? '停用' : '启用'),
            h('button', { class: 'op-btn', type: 'button', onClick: () => renameKey(row) }, '重命名'),
            h('button', { class: 'op-btn danger', type: 'button', onClick: () => deleteKey(row) }, '删除')
          ))
        );
        tbody.appendChild(tr);
      }
    }

    function openCreate() {
      const fName = h('input', { type: 'text', maxLength: 100, placeholder: '如：公众号 Agent / 素材 Agent' });
      const errBox = h('div', { class: 'alert alert-error', role: 'alert', style: 'display:none' });
      let m;
      const submitBtn = h('button', { class: 'btn btn-primary', type: 'button' }, '创建');
      const submit = () => withBusy(submitBtn, async () => {
        const name = fName.value.trim();
        if (!name) { errBox.textContent = '请填写名称'; errBox.style.display = ''; return; }
        try {
          const created = await api('POST', '/api/apikeys', { name });
          m.close();
          showKeyResult(created);
          load();
        } catch (e) {
          errBox.textContent = e.message;
          errBox.style.display = '';
        }
      });
      m = openModal({
        title: '创建 API Key',
        body: h('div', { class: 'form' },
          h('label', { class: 'field' }, h('span', null, '名称 ', h('em', { class: 'req' }, '*')), fName),
          errBox
        ),
        footer: [
          h('button', { class: 'btn', type: 'button', onClick: () => m.close() }, '取消'),
          submitBtn,
        ],
      });
      submitBtn.addEventListener('click', submit);
      fName.focus();
    }

    function showKeyResult(created) {
      let m;
      const keyBox = h('div', { class: 'key-box' }, created.key);
      const copyBtn = h('button', {
        class: 'btn btn-primary', type: 'button',
        onClick: async () => {
          const ok = await copyText(created.key);
          toast(ok ? 'Key 已复制' : '复制失败，请手动选择复制', !ok);
        },
      }, '复制 Key');
      m = openModal({
        title: 'API Key 创建成功',
        size: 'sm',
        body: [
          h('div', { class: 'alert alert-info' }, '完整 Key 只展示这一次，关闭窗口后无法再次查看，请立即复制保存。'),
          keyBox,
          h('div', { class: 'cell-muted', style: 'font-size:12px' }, `名称：${created.name}`),
        ],
        footer: [copyBtn, h('button', { class: 'btn', type: 'button', onClick: () => m.close() }, '我已保存，关闭')],
      });
      copyBtn.focus();
    }

    async function toggleKey(row) {
      try {
        await api('PATCH', '/api/apikeys/' + row.id, { enabled: !row.enabled });
        toast(row.enabled ? '已停用' : '已启用');
        load();
      } catch (e) { toast(e.message, true); }
    }

    function renameKey(row) {
      const fName = h('input', { type: 'text', maxLength: 100, value: row.name });
      let m;
      const submitBtn = h('button', { class: 'btn btn-primary', type: 'button' }, '保存');
      const submit = () => withBusy(submitBtn, async () => {
        const name = fName.value.trim();
        if (!name) { toast('名称不能为空', true); fName.focus(); return; }
        try {
          await api('PATCH', '/api/apikeys/' + row.id, { name });
          m.close();
          toast('已重命名');
          load();
        } catch (e) { toast(e.message, true); }
      });
      m = openModal({
        title: `重命名 API Key #${row.id}`,
        size: 'sm',
        body: h('label', { class: 'field' }, h('span', null, '名称'), fName),
        footer: [
          h('button', { class: 'btn', type: 'button', onClick: () => m.close() }, '取消'),
          submitBtn,
        ],
      });
      submitBtn.addEventListener('click', submit);
      fName.focus();
      fName.select();
    }

    async function deleteKey(row) {
      const yes = await confirmDialog('删除 API Key', `确定删除「${row.name}」（${row.key_prefix}…）吗？使用该 Key 的 Agent 将立即无法调用接口。`);
      if (!yes) return;
      try {
        await api('DELETE', '/api/apikeys/' + row.id);
        toast('已删除');
        load();
      } catch (e) { toast(e.message, true); }
    }

    $('#btn-new-key').addEventListener('click', openCreate);
    load();
  }

  /* ==================== 账号管理 ==================== */

  function initAccount() {
    const form = $('#account-form');
    const fUsername = $('#acc-username');
    const fUpdated = $('#acc-updated');
    const fNew = $('#acc-new-password');
    const fNew2 = $('#acc-new-password2');
    const fCur = $('#acc-current-password');
    const submitBtn = form.querySelector('button[type="submit"]');
    const errBox = h('div', { class: 'alert alert-error', role: 'alert', style: 'display:none' });
    form.prepend(errBox);

    function showErr(msg) {
      if (!msg) { errBox.style.display = 'none'; return; }
      errBox.textContent = msg;
      errBox.style.display = '';
    }

    api('GET', '/api/account').then((acc) => {
      fUsername.value = acc.username;
      fUpdated.value = acc.updated_at;
    }).catch((e) => showErr('加载失败：' + e.message));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      showErr('');
      const newPassword = fNew.value;
      if (newPassword && newPassword !== fNew2.value) return showErr('两次输入的新密码不一致');
      if (!fCur.value) return showErr('请输入当前密码');

      const payload = { username: fUsername.value.trim(), currentPassword: fCur.value };
      if (newPassword) payload.newPassword = newPassword;

      withBusy(submitBtn, async () => {
        try {
          const updated = await api('PUT', '/api/account', payload);
          fUpdated.value = updated.updated_at;
          fCur.value = ''; fNew.value = ''; fNew2.value = '';
          toast(newPassword ? '已保存，密码已更新' : '已保存');
        } catch (err) {
          showErr(err.message);
        }
      });
    });

    /* ---- 数据备份与恢复 ---- */
    const backupBtn = $('#btn-backup-download');
    if (backupBtn) {
      backupBtn.addEventListener('click', () => withBusy(backupBtn, async () => {
        try {
          const res = await fetch('/api/backup', { credentials: 'same-origin' });
          if (res.status === 401) { location.href = '/login'; return; }
          if (!res.ok) {
            let msg = '下载失败';
            try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch {}
            throw new Error(msg);
          }
          const blob = await res.blob();
          const cd = res.headers.get('Content-Disposition') || '';
          const m = /filename="([^"]+)"/.exec(cd);
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = m ? m[1] : 'info-bridge-backup.json';
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 1500);
          toast('备份已下载，请妥善保存');
        } catch (e) {
          toast(e.message, true);
        }
      }));
    }

    const restoreBtn = $('#btn-backup-restore');
    const restoreInput = $('#backup-file-input');
    if (restoreBtn && restoreInput) {
      restoreBtn.addEventListener('click', () => restoreInput.click());
      restoreInput.addEventListener('change', async () => {
        const file = restoreInput.files && restoreInput.files[0];
        if (!file) return;
        const yes = await confirmDialog(
          '恢复备份',
          `将用「${file.name}」覆盖当前全部数据（消息、文件、API Key、管理员账号和已上传文件），且不可撤销。确定要继续吗？`,
          '覆盖并恢复'
        );
        if (!yes) { restoreInput.value = ''; return; }
        const fd = new FormData();
        fd.append('file', file);
        restoreBtn.disabled = true;
        try {
          const res = await fetch('/api/restore', { method: 'POST', body: fd, credentials: 'same-origin' });
          if (res.status === 401) { location.href = '/login'; return; }
          let j = null;
          try { j = await res.json(); } catch {}
          if (!res.ok || !j || !j.ok) throw new Error((j && j.error && j.error.message) || `恢复失败（${res.status}）`);
          const d = j.data;
          toast(`恢复成功：消息 ${d.messages} 条、文件 ${d.files} 条、API Key ${d.api_keys} 个、上传文件 ${d.uploads} 个`);
          setTimeout(() => location.reload(), 1200);
        } catch (e) {
          toast(e.message, true);
        } finally {
          restoreBtn.disabled = false;
          restoreInput.value = '';
        }
      });
    }
  }

  /* ==================== 接口文档页 ==================== */

  function initDocs() {
    const body = $('#docs-body');
    const toc = $('#docs-toc');
    if (!body) return;
    const heads = Array.from(body.querySelectorAll('h2, h3'));
    const links = [];

    if (toc) {
      toc.appendChild(h('div', { class: 'docs-toc-title' }, '文档目录'));
      heads.forEach((el, i) => {
        const id = 'sec-' + (i + 1);
        el.id = id;
        const a = h('a', {
          href: '#' + id,
          class: el.tagName === 'H3' ? 'toc-h3' : '',
          title: el.textContent.trim(),
        }, el.textContent.trim());
        toc.appendChild(a);
        links.push({ a, el });
      });
    }

    // 滚动高亮当前章节（在 .main 滚动容器内）
    const scroller = $('.main');
    if (scroller && links.length) {
      const setActive = (target) => {
        links.forEach((lnk) => lnk.a.classList.toggle('active', lnk.a === target));
      };
      links.forEach((lnk) => lnk.a.addEventListener('click', () => setActive(lnk.a)));
      let ticking = false;
      scroller.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          ticking = false;
          const top = scroller.getBoundingClientRect().top + 90;
          let cur = links[0];
          for (const lnk of links) {
            if (lnk.el.getBoundingClientRect().top <= top) cur = lnk; else break;
          }
          if (cur) setActive(cur.a);
        });
      }, { passive: true });
      // 带 hash 进入时定位到对应章节
      if (location.hash) {
        const target = body.querySelector(location.hash);
        if (target) target.scrollIntoView();
      }
      setActive(links[0].a);
    }

    // 代码块复制按钮
    body.querySelectorAll('pre').forEach((pre) => {
      const btn = h('button', { class: 'code-copy', type: 'button', 'aria-label': '复制代码' }, '复制');
      btn.addEventListener('click', async () => {
        const code = (pre.querySelector('code') || pre).innerText;
        let ok = false;
        try {
          await navigator.clipboard.writeText(code);
          ok = true;
        } catch {
          const ta = document.createElement('textarea');
          ta.value = code;
          ta.style.cssText = 'position:fixed;opacity:0';
          document.body.appendChild(ta);
          ta.select();
          try { ok = document.execCommand('copy'); } catch {}
          ta.remove();
        }
        btn.textContent = ok ? '已复制' : '复制失败';
        btn.classList.toggle('copied', ok);
        setTimeout(() => { btn.textContent = '复制'; btn.classList.remove('copied'); }, 1600);
      });
      pre.appendChild(btn);
    });
  }

  /* ==================== 启动 ==================== */

  initNav();

  const page = document.body.dataset.page;
  if (page === 'messages') initMessages();
  else if (page === 'files') initFiles();
  else if (page === 'apikeys') initApiKeys();
  else if (page === 'account') initAccount();
  else if (page === 'docs') initDocs();
})();