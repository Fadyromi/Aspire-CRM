(function () {
  const S = window.Store;
  const STAGES = { new_lead: 'New Lead', contacted: 'Contacted', qualified: 'Qualified', proposal: 'Proposal / Offer Submitted', under_contract: 'Under Contract / Pending', compliance_review: 'Compliance Review', closed_won: 'Closed Won', closed_lost: 'Closed Lost' };
  const ROLES = { super_admin: 'Super Admin', admin: 'Admin', agent: 'Agent', tc: 'Transaction Coordinator' };
  const TYPES = { client: 'Client', marketer: 'Marketer', survey: 'Survey' };
  const LSTAT = { new: 'New', contacted: 'Contacted', interested: 'Interested', not_interested: 'Not Interested', negotiating: 'Negotiating', signed: 'Signed' };
  const CSTAT = { active: 'Active', not_active: 'Not Active', out: 'Out' };
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => 'EGP ' + Math.round(Number(n) || 0).toLocaleString('en-US');
  const when = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const day = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
  const pill = (t, k = '') => `<span class="pill ${k}">${esc(t)}</span>`;
  const opts = (map, sel) => Object.entries(map).map(([v, l]) => `<option value="${esc(v)}" ${v === (sel ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');

  if (!document.querySelector('#remind')) document.body.insertAdjacentHTML('beforeend', '<aside id="remind" class="remind" hidden></aside>');
  let D, me, filters = { q: '', source: '', agent: '', status: '' }, listView = false, chart, lastDraw;
  const isMgr = () => ['super_admin', 'admin'].includes(me.role);
  const isSuper = () => me.role === 'super_admin';
  const byId = (t, id) => D[t].find((r) => r.id === id);
  const fullName = (c) => (c ? `${c.first_name} ${c.last_name || ''}`.trim() : '—');
  const userName = (id) => byId('users', id)?.name || 'Unassigned';
  const settings = () => D.app_settings[0];
  const agents = (none = 'Unassigned') => ({ '': none, ...Object.fromEntries(D.users.filter((u) => u.status === 'active' && u.role !== 'tc').map((u) => [u.id, u.name])) });
  const sources = (sel) => ({ '': '—', ...Object.fromEntries(D.lead_sources.map((s) => [s.name, s.name])), ...(sel ? { [sel]: sel } : {}) });
  const open = (d) => !d.stage.startsWith('closed');
  const stale = (d) => open(d) && Date.now() - new Date(d.last_activity_at) > settings().stale_days * 864e5;
  const missingDocs = (d) => D.compliance_docs.filter((x) => x.deal_id === d.id && x.required && x.status !== 'approved');
  const LCOLOR = { new: 'warn', contacted: 'info', interested: 'info', not_interested: 'bad', negotiating: 'info', signed: 'good' };
  const contactStatus = (c) => [LSTAT[c.lead_status] || 'New', LCOLOR[c.lead_status] || 'warn'];
  // Coordinators cannot change status; agents cannot move a signed client back.
  const canStatus = (c) => me.role !== 'tc' && (isMgr() || c.lead_status !== 'signed');
  const statusSelect = (c) => (canStatus(c) ? `<select data-ls="${esc(c.id)}" aria-label="Lead status">${opts(LSTAT, c.lead_status)}</select>` : pill(...contactStatus(c)));
  function bindStatus(el) {
    el.querySelectorAll('[data-ls]').forEach((x) => (x.onchange = () => {
      const c = byId('contacts', x.dataset.ls), v = x.value;
      if (v === 'signed' && !confirm(`Mark ${fullName(c)} as Signed? They move to Signed Clients${isMgr() ? '.' : ' and only an Admin can move them back.'}`)) return render();
      act(() => S.update('contacts', c.id, { lead_status: v }), v === 'signed' ? 'Moved to Signed Clients' : 'Status updated');
    }));
  }

  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' err' : ''); t.hidden = false;
    clearTimeout(t.timer); t.timer = setTimeout(() => (t.hidden = true), 4500);
  }
  // Every change goes through here: run it, reload, redraw, and report refusals.
  async function act(fn, ok) {
    try { await fn(); filters.q = ''; await refresh(); if (ok) toast(ok); return true; }
    catch (e) { toast(e.message, true); await refresh(); return false; }
  }
  async function refresh() {
    const id = await S.userId();
    if (!id) return loginScreen();
    D = await S.load();
    me = byId('users', id);
    if (!me || me.status !== 'active') { await S.logout(); loginScreen(); return toast('This account is not active. Ask the Super Admin.', true); }
    render();
  }

  function loginScreen() {
    focus = null; pageNo = 0;
    shownPage = null;
    $('#remind').hidden = true; alerted = ''; announced.clear();
    $('#drawer').hidden = true;
    $('#app').innerHTML = `<div class="login"><div class="card hero"><img class="hero-logo" src="logo.jpg" width="720" height="778" alt="البورصة ببساطة - Borsa Be Basata"><h1>Welcome to Borsa Be Basata CRM system</h1><p class="muted">Aspire Securities &amp; Bonds CRM</p>
      <form id="login"><label>Email<input name="email" type="email" required></label>
      ${S.demo ? '' : '<label>Password<input name="password" type="password" required></label>'}
      <button class="primary">Sign in</button></form></div>
      ${S.demo ? `<div class="card"><b>Demo mode</b><p class="muted">Sample data, saved only in this browser. Pick a role:</p><div class="row">
        <button data-demo="manager@demo.local">Super Admin</button><button data-demo="agent@demo.local">Agent</button><button data-demo="tc@demo.local">Coordinator</button></div></div>` : ''}</div>`;
    const go = async (email, pw) => { try { await S.login(email, pw); location.hash = '#dashboard'; await refresh(); } catch (e) { toast(e.message, true); } };
    $('#login').onsubmit = (e) => { e.preventDefault(); const f = e.target; go(f.email.value.trim(), f.password?.value); };
    document.querySelectorAll('[data-demo]').forEach((b) => (b.onclick = () => go(b.dataset.demo)));
  }

  function route() { const [page, id] = location.hash.slice(1).split('/'); return { page: page || 'dashboard', id }; }
  const avatar = (name) => `<span class="avatar" aria-hidden="true">${esc(String(name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span>`;
  const ICONS = { team: 'M4 20h16M6 16l4-5 3 3 5-8M18 6h-4M18 6v4', dashboard: 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z', contacts: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-7 7-7s7 3 7 7M17 4a4 4 0 0 1 0 7M18 14c3 1 4 4 4 7',
    calendar: 'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4', pipeline: 'M3 4h5v16H3zM10 4h5v11h-5zM17 4h4v7h-4z', print: 'M4 20V10M10 20V4M16 20v-7M22 20H2', clients: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM8 12l3 3 5-6',
    inventory: 'M3 8h18v12H3zM8 8V5h8v3', admin: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4' };
  const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}"/></svg>`;

  let shownPage = null, animateChart = true;
  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Whole-number cards count up from zero.
  function countUp(el) {
    if (calm()) return;
    el.querySelectorAll('.kpi b').forEach((b) => {
      const text = b.textContent, found = text.match(/[\d,]+/);
      if (!found) return;
      const end = Number(found[0].replace(/,/g, '')), t0 = performance.now();
      const step = (now) => {
        const p = Math.min((now - t0) / 700, 1);
        b.textContent = p < 1 ? text.replace(found[0], Math.round(end * (1 - (1 - p) ** 3)).toLocaleString('en-US')) : text;
        if (p < 1 && b.isConnected) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  function render() {
    const { page, id } = route();
    const section = page !== 'contact' ? page : byId('contacts', id)?.lead_status === 'signed' && me.role !== 'tc' ? 'clients' : 'contacts';
    const links = [['dashboard', 'Dashboard'], ['contacts', 'Leads & Contacts'], ['pipeline', 'Deal Pipeline'], ...(me.role !== 'tc' ? [['calendar', 'Calendar']] : []), ...(me.role !== 'tc' ? [['print', 'Daily Print']] : []), ...(me.role !== 'tc' ? [['clients', 'Signed Clients']] : []),
      ...(settings().assets_enabled ? [['inventory', 'Inventory / Assets']] : []), ...(isMgr() ? [['team', 'Team Performance'], ['admin', 'Admin & Settings']] : [])];
    $('#app').innerHTML = `<div class="shell"><nav><a class="brand" href="#dashboard"><img src="logo-mark.png" width="44" height="44" alt=""><div>Borsa Be Basata<small>Aspire CRM${S.demo ? ' · DEMO' : ''}</small></div></a>
      ${links.map(([k, l]) => `<a href="#${k}" class="${section === k ? 'on' : ''}">${icon(k)}<span>${l}</span>${k === 'calendar' && myDue().length ? `<em>${myDue().length}</em>` : ''}</a>`).join('')}
      <div class="me"><div class="who">${avatar(me.name)}<div>${esc(me.name)}<small>${ROLES[me.role]}</small></div></div><button class="small" id="pw" ${S.demo ? 'hidden' : ''}>Password</button> <button class="small" id="out">Sign out</button></div></nav><main></main></div>`;
    const leadsLink = document.querySelector('nav a[href="#contacts"]');
    leadsLink.onclick = () => { if (focus) { focus = null; if (location.hash === '#contacts') render(); } };
    $('#out').onclick = async () => { await S.logout(); $('#toast').hidden = true; loginScreen(); };
    $('#pw').onclick = () => form('Change my password', '<label>New password (8+ characters)<input name="p" type="password" minlength="8" required></label>', (v) => S.changePassword(v.p));
    const views = { team, calendar, clients: signedClients, print: dailyPrint, dashboard, contacts, contact: profile, pipeline, inventory, admin };
    const fresh = shownPage !== location.hash;
    shownPage = location.hash;
    if (fresh) $('main').classList.add('enter');
    animateChart = fresh;
    (views[page] || dashboard)($('main'), id);
    if (fresh) countUp($('main'));
    reminder();
  }

  // Side drawer form used by all add/edit actions.
  function form(title, body, submit, extra) {
    const d = $('#drawer'); d.hidden = false;
    d.innerHTML = `<div class="head"><h2>${esc(title)}</h2><button type="button" data-x>Close</button></div><form>${body}<div class="row"><button class="primary">Save</button></div></form>`;
    $('[data-x]', d).onclick = () => (d.hidden = true);
    $('form', d).onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target));
      if (await act(() => submit(v), 'Saved')) d.hidden = true;
    };
    extra?.(d);
  }

  // ---- follow-ups ----
  const ymd = (v) => { const x = new Date(v); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const clock = (v) => new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  // Signed clients are left out of every follow-up count, reminder and the calendar.
  const isSigned = (t) => byId('contacts', t.contact_id)?.lead_status === 'signed';
  const openTasks = () => D.tasks.filter((t) => !t.done && !isSigned(t));
  const isLate = (t) => !t.done && new Date(t.due_at) < new Date();
  const byDue = (a, b) => a.due_at.localeCompare(b.due_at);
  const myDue = () => openTasks().filter((t) => t.assigned_agent_id === me.id && ymd(t.due_at) <= ymd(Date.now())).sort(byDue);
  const taskItem = (t, actions = true) => {
    const c = byId('contacts', t.contact_id);
    return `<div class="task ${t.done ? 'done' : isLate(t) ? 'late' : ''}" data-open-lead="${esc(t.contact_id)}" tabindex="0" title="Open in Leads &amp; Contacts"><div class="when">${clock(t.due_at)}<small>${day(t.due_at).slice(0, 6)}</small></div>
      <div class="what"><span class="link">${esc(fullName(c))}</span><div class="muted">${esc(t.title)}${c?.phone ? ' · ' + esc(c.phone) : ''}</div><div class="muted">Assigned to <b>${esc(userName(t.assigned_agent_id))}</b></div></div>
      ${t.done ? pill('done', 'good') : isLate(t) ? pill('late', 'bad') : ''}
      ${actions && !t.done ? `<button class="small" data-done="${esc(t.id)}">Done</button><button class="small" data-move-task="${esc(t.id)}">Reschedule</button>` : ''}</div>`;
  };
  const localInput = (v) => `${ymd(v)}T${clock(v)}`;
  function bindTasks(el) {
    el.querySelectorAll('[data-open-lead]').forEach((x) => {
      const go = (e) => { if (e.target.closest('button')) return; $('#remind').hidden = true; gotoLeads([x.dataset.openLead], `follow-up with ${fullName(byId('contacts', x.dataset.openLead))}`); };
      x.onclick = go;
      x.onkeydown = (e) => { if (e.key === 'Enter') go(e); };
    });
    el.querySelectorAll('[data-done]').forEach((x) => (x.onclick = () => act(() => S.update('tasks', x.dataset.done, { done: true }), 'Follow-up done')));
    el.querySelectorAll('[data-move-task]').forEach((x) => (x.onclick = () => {
      const t = byId('tasks', x.dataset.moveTask);
      form('Reschedule follow-up', `<label>New date and time<input name="due_at" type="datetime-local" required value="${localInput(t.due_at)}"></label>`,
        (v) => S.update('tasks', t.id, { due_at: new Date(v.due_at).toISOString() }));
    }));
  }
  function scheduleForm(date) {
    const people = D.contacts.filter((c) => c.lead_status !== 'signed').sort((a, b) => fullName(a).localeCompare(fullName(b)));
    form('Schedule follow-up', `<label>Lead or client<select name="contact_id" required>${opts({ '': 'Choose…', ...Object.fromEntries(people.map((c) => [c.id, `${fullName(c)} ${c.phone || ''}`])) })}</select></label>
      <label>Date and time<input name="due_at" type="datetime-local" required value="${date}T10:00"></label><label>What to do<input name="title" required value="Follow-up call"></label>`,
      (v) => S.insert('tasks', { contact_id: v.contact_id, title: v.title, due_at: new Date(v.due_at).toISOString(), assigned_agent_id: byId('contacts', v.contact_id).assigned_agent_id, done: false }));
  }

  // Pop-up once a day per sign-in; then a note whenever a follow-up's time arrives.
  let alerted = '';
  const announced = new Set();
  function reminder() {
    if (me.role === 'tc') return;
    const due = myDue(), key = me.id + ymd(Date.now());
    if (!due.length || alerted === key) return;
    alerted = key;
    due.filter(isLate).forEach((t) => announced.add(t.id));
    const box = $('#remind');
    box.innerHTML = `<div class="head"><h2>Follow up today (${due.length})</h2><button class="small" data-x>Dismiss</button></div>
      <div class="list">${due.slice(0, 6).map((t) => taskItem(t, false)).join('')}</div>${due.length > 6 ? `<p class="muted">and ${due.length - 6} more</p>` : ''}
      <a class="btn primary" href="#calendar">Open calendar</a>`;
    box.hidden = false;
    bindTasks(box);
    box.querySelectorAll('[data-x], a').forEach((x) => x.addEventListener('click', () => (box.hidden = true)));
  }
  setInterval(() => {
    if (!D || !me || me.role === 'tc' || !$('nav')) return;
    const t = myDue().find((x) => isLate(x) && !announced.has(x.id));
    if (!t) return;
    announced.add(t.id);
    toast(`⏰ Time to follow up with ${fullName(byId('contacts', t.contact_id))}`);
  }, 30000);

  let calMonth = '', calDay = '', calAgent = '';
  function calendar(el) {
    if (me.role === 'tc') return dashboard(el);
    const today = ymd(Date.now());
    calDay ||= today; calMonth ||= today.slice(0, 7);
    const [y, m] = calMonth.split('-').map(Number);
    const mine = (t) => !isMgr() || !calAgent || t.assigned_agent_id === calAgent;
    const all = D.tasks.filter(mine).sort(byDue), pending = openTasks().filter(mine).sort(byDue);
    const shown = all.filter((t) => !isSigned(t));
    const start = new Date(y, m - 1, 1);
    start.setDate(1 - start.getDay());
    const cells = [...Array(42)].map((_, i) => { const x = new Date(start); x.setDate(start.getDate() + i); return x; });
    const onDay = shown.filter((t) => ymd(t.due_at) === calDay);
    const late = pending.filter((t) => ymd(t.due_at) < today);
    el.innerHTML = `<div class="head"><h1>Follow-up Calendar</h1><div class="row">
        ${isMgr() ? `<select id="cagent">${opts(agents('All agents'), calAgent)}</select>` : ''}<button class="primary" id="sched">+ Schedule follow-up</button></div></div>
      <div class="split"><div class="card"><div class="head"><h2>${new Date(y, m - 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' })}</h2><div class="row"><button class="small" data-m="-1" aria-label="Previous month">‹</button><button class="small" data-m="0">Today</button><button class="small" data-m="1" aria-label="Next month">›</button></div></div>
        <div class="cal">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="dow">${d}</div>`).join('')}
        ${cells.map((x) => { const k = ymd(x), ts = shown.filter((t) => ymd(t.due_at) === k); return `<button class="cell ${x.getMonth() !== m - 1 ? 'out' : ''} ${k === today ? 'today' : ''} ${k === calDay ? 'sel' : ''}" data-day="${k}"><b>${x.getDate()}</b>
          ${ts.slice(0, 3).map((t) => `<span class="chip ${t.done ? 'done' : isLate(t) ? 'late' : ''}" title="Assigned to ${esc(userName(t.assigned_agent_id))}">${clock(t.due_at)} ${esc(fullName(byId('contacts', t.contact_id)))}</span>`).join('')}${ts.length > 3 ? `<span class="muted">+${ts.length - 3} more</span>` : ''}</button>`; }).join('')}</div></div>
      <div><div class="card"><h2>${calDay === today ? 'Today' : day(calDay + 'T12:00')} (${onDay.length})</h2><div class="list">${onDay.map((t) => taskItem(t)).join('') || '<p class="muted">No follow-ups on this day.</p>'}</div></div>
        ${late.length ? `<div class="card"><h2>Late from earlier days (${late.length})</h2><div class="list">${late.map((t) => taskItem(t)).join('')}</div></div>` : ''}</div></div>`;
    $('#sched').onclick = () => scheduleForm(calDay);
    if ($('#cagent')) $('#cagent').onchange = (e) => { calAgent = e.target.value; render(); };
    // A day with follow-ups opens those leads; an empty day is selected for scheduling.
    el.querySelectorAll('[data-day]').forEach((x) => (x.onclick = () => {
      calDay = x.dataset.day; calMonth = calDay.slice(0, 7);
      const ids = shown.filter((t) => ymd(t.due_at) === calDay).map((t) => t.contact_id);
      if (ids.length) gotoLeads(ids, `follow-ups on ${day(calDay + 'T12:00')}`); else render();
    }));
    el.querySelectorAll('[data-m]').forEach((x) => (x.onclick = () => {
      const n = +x.dataset.m;
      if (!n) { calDay = today; calMonth = today.slice(0, 7); } else calMonth = ymd(new Date(y, m - 1 + n, 1)).slice(0, 7);
      render();
    }));
    bindTasks(el);
  }

  function dashboard(el) {
    const active = D.deals.filter(open), m = ymd(Date.now()).slice(0, 7), today = ymd(Date.now());
    const closing = active.filter((d) => d.expected_close_date?.slice(0, 7) === m);
    const leads = D.contacts.filter((c) => c.lead_status !== 'signed'), signed = D.contacts.length - leads.length;
    const pending = openTasks(), late = pending.filter(isLate).sort(byDue), todays = pending.filter((t) => ymd(t.due_at) === today).sort(byDue);
    const items = [
      ...active.filter((d) => missingDocs(d).length && ['under_contract', 'compliance_review'].includes(d.stage)).map((d) => ['Missing docs', 'warn', `${d.title} · ${missingDocs(d).length} not approved`, d.contact_id]),
      ...active.filter(stale).map((d) => ['Stale deal', 'warn', `${d.title} · last activity ${day(d.last_activity_at)}`, d.contact_id]),
    ];
    const kpi = (label, value, note, tone, href) => `<a class="card kpi ${tone}" href="${href}"><span>${label}</span><b>${value}</b><small>${note}</small></a>`;
    const team = D.users.filter((u) => u.role !== 'tc' && u.status === 'active').map((u) => {
      const cs = D.contacts.filter((c) => c.assigned_agent_id === u.id), lt = late.filter((t) => t.assigned_agent_id === u.id);
      return { u, leads: cs.filter((c) => c.lead_status !== 'signed').length, signed: cs.filter((c) => c.lead_status === 'signed').length, follow: pending.filter((t) => t.assigned_agent_id === u.id).length, late: lt.length, oldest: lt[0]?.due_at };
    }).sort((a, b) => b.late - a.late || b.leads - a.leads);
    // Whatever no listed agent holds, so the rows always add up to the totals.
    const rest = { leads: leads.length, signed, follow: pending.length, late: late.length };
    team.forEach((x) => Object.keys(rest).forEach((k) => (rest[k] -= x[k])));
    el.innerHTML = `<div class="head"><div><h1>Dashboard</h1><span class="muted">Welcome, ${esc(me.name)} · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div></div>
      <div class="grid">
        ${kpi('Leads', leads.length, `${leads.filter((c) => c.lead_status === 'new').length} not contacted yet`, 'blue', '#contacts')}
        ${kpi('Signed clients', signed, `${D.contacts.length ? Math.round((signed / D.contacts.length) * 100) : 0}% of all contacts`, 'green', me.role === 'tc' ? '#contacts' : '#clients')}
        ${kpi('Follow-ups today', todays.length, `${todays.filter((t) => !isLate(t)).length} still ahead`, 'amber', me.role === 'tc' ? '#dashboard' : '#calendar')}
        ${kpi('Late follow-ups', late.length, late.length ? `oldest ${day(late[0].due_at)}` : 'all on time', late.length ? 'red' : 'green', me.role === 'tc' ? '#dashboard' : '#calendar')}
      </div>
      ${isMgr() ? `<div class="card table"><h2>Agents summary</h2><table><tr><th>Agent</th><th>Leads</th><th>Signed clients</th><th>Follow-ups</th><th>Late follow-ups</th><th>Oldest late</th><th>State</th></tr>
        ${team.map((x) => `<tr><td>${avatar(x.u.name)} ${esc(x.u.name)}</td><td>${x.leads}</td><td>${x.signed}</td><td>${x.follow}</td><td><b>${x.late}</b></td><td>${x.oldest ? day(x.oldest) : '—'}</td><td>${x.late ? pill('Late', 'bad') : pill('On time', 'good')}</td></tr>`).join('')}
        ${Object.values(rest).some(Boolean) ? `<tr><td class="muted">Unassigned / inactive</td><td>${rest.leads}</td><td>${rest.signed}</td><td>${rest.follow}</td><td>${rest.late}</td><td></td><td></td></tr>` : ''}
        <tr class="total"><td>Total</td><td>${leads.length}</td><td>${signed}</td><td>${pending.length}</td><td>${late.length}</td><td></td><td></td></tr></table></div>` : ''}
      <div class="two">
        <div class="card"><h2>Late follow-ups</h2><div class="list">${late.slice(0, 6).map((t) => taskItem(t)).join('') || '<p class="muted">Nothing is late.</p>'}</div></div>
        <div class="card"><h2>Today</h2><div class="list">${todays.filter((t) => !isLate(t)).slice(0, 6).map((t) => taskItem(t)).join('') || '<p class="muted">Nothing else scheduled today.</p>'}</div></div>
      </div>
      <div class="grid">
        ${kpi('Total active deals', active.length, 'open in the pipeline', 'blue', '#pipeline')}
        ${kpi('Pipeline volume', money(active.reduce((s, d) => s + +d.deal_value, 0)), 'value of open deals', 'blue', '#pipeline')}
        ${kpi('Closing this month', closing.length, money(closing.reduce((s, d) => s + +d.deal_value, 0)), 'amber', '#pipeline')}
      </div>
      <div class="two">
        <div class="card"><h2>Monthly revenue</h2><div style="height:220px"><canvas id="rev"></canvas></div></div>
        <div class="card"><h2>Action required (${items.length})</h2>${items.map(([k, c, t, cid]) => `<p>${pill(k, c)} <a class="link" href="#contact/${esc(cid)}">${esc(t)}</a></p>`).join('') || '<p class="muted">Nothing pending.</p>'}</div>
      </div>`;
    bindTasks(el);
    if (window.Chart) {
      const months = [...Array(6)].map((_, i) => { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() - 5 + i); return x; });
      const key = (x) => x.getFullYear() * 12 + x.getMonth();
      chart?.destroy();
      chart = new Chart($('#rev'), { type: 'bar', data: { labels: months.map((x) => x.toLocaleString('en-GB', { month: 'short', year: '2-digit' })),
        datasets: [{ label: 'EGP', backgroundColor: '#2563eb', borderRadius: 6, data: months.map((x) => D.deals.filter((d) => d.stage === 'closed_won' && key(new Date(d.closed_at)) === key(x)).reduce((s, d) => s + +d.estimated_gci, 0)) }] },
        options: { maintainAspectRatio: false, animation: animateChart && !calm() ? { duration: 900 } : false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: { border: { display: false } } } } });
    }
  }

  const PAGE = 200;
  let pageNo = 0, focus = null;
  // Open Leads & Contacts showing only these leads (from the calendar or a follow-up card).
  function gotoLeads(ids, label) {
    focus = { ids: new Set(ids), label };
    filters = { q: '', source: '', agent: '', status: '' };
    pageNo = 0;
    if (location.hash === '#contacts') render(); else location.hash = '#contacts';
  }
  const filtered = () => D.contacts.filter((c) => {
    if (focus && !focus.ids.has(c.id)) return false;
    if (c.lead_status === 'signed' && me.role !== 'tc') return false;
    const text = `${fullName(c)} ${c.phone || ''} ${c.email || ''} ${c.tags || ''}`.toLowerCase();
    return text.includes(filters.q.toLowerCase()) && (!filters.source || c.lead_source === filters.source) &&
      (!filters.agent || (c.assigned_agent_id || 'none') === filters.agent) && (!filters.status || c.lead_status === filters.status);
  }).sort((a, b) => b.created_at.localeCompare(a.created_at));

  function contacts(el) {
    const statuses = { '': 'All statuses', ...Object.fromEntries(Object.entries(LSTAT).filter(([k]) => k !== 'signed' || me.role === 'tc')) };
    el.innerHTML = `<div class="head"><h1>Leads &amp; Contacts</h1><div class="row">
        ${me.role !== 'tc' ? '<button class="primary" id="add">+ Quick add lead</button>' : ''}
        ${isMgr() ? '<button id="imp">Import CSV / TXT / Excel</button><input type="file" id="file" accept=".csv,.txt,.tsv,.xlsx,.xls" hidden>' : ''}
        <button data-exp="xlsx">Export Excel</button><button data-exp="csv">CSV</button><button data-exp="txt">Notepad</button></div></div>
      <div class="card"><div class="row"><input id="q" placeholder="Search name, phone, email, tag" value="${esc(filters.q)}">
        <select id="source">${opts({ ...sources(), '': 'All sources' }, filters.source)}</select>
        ${isMgr() ? `<select id="agent">${opts({ ...agents('All agents'), none: 'Unassigned' }, filters.agent)}</select>` : ''}
        <select id="status">${opts(statuses, filters.status)}</select></div><div id="list"></div></div>`;
    const draw = () => {
      const rows = filtered(), pages = Math.max(1, Math.ceil(rows.length / PAGE));
      pageNo = Math.min(Math.max(pageNo, 0), pages - 1);
      const shown = rows.slice(pageNo * PAGE, (pageNo + 1) * PAGE);
      const pager = pages < 2 ? '' : `<div class="pager"><button data-page="${pageNo - 1}" ${pageNo ? '' : 'disabled'} aria-label="Previous page">‹ Previous</button>
        ${Array.from({ length: pages }, (_, i) => `<button class="dot ${i === pageNo ? 'on' : ''}" data-page="${i}">${i + 1}</button>`).join('')}
        <button data-page="${pageNo + 1}" ${pageNo < pages - 1 ? '' : 'disabled'} aria-label="Next page">Next ›</button>
        <span class="muted">${pageNo * PAGE + 1}–${pageNo * PAGE + shown.length} of ${rows.length}</span></div>`;
      $('#list').innerHTML = `<p class="muted">${rows.length} contacts</p>
        ${focus ? `<div class="focus">Showing: <b>${esc(focus.label)}</b> <button class="small" id="unfocus">Show all leads</button></div>` : ''}
        ${isMgr() ? `<div class="row"><select id="bulk">${opts(agents('Assign selected to…'))}</select><button class="danger" id="delsel" disabled>Delete selected</button></div>` : ''}
        ${pager}<div class="table slide"><table><tr>${isMgr() ? '<th><input type="checkbox" id="all"></th>' : ''}<th>Name</th><th>Phone</th><th>Source</th><th>Status</th><th>Assigned to</th><th>Last contact</th></tr>
        ${shown.map((c) => `<tr>${isMgr() ? `<td><input type="checkbox" class="pick" value="${esc(c.id)}"></td>` : ''}<td><a class="link" href="#contact/${esc(c.id)}">${esc(fullName(c))}</a></td><td>${esc(c.phone)}</td>
          <td>${c.lead_source ? pill(c.lead_source) : ''}</td><td>${statusSelect(c)}</td><td>${esc(userName(c.assigned_agent_id))}</td><td>${when(c.last_contacted_at)}</td></tr>`).join('')}</table></div>${pager}`;
      $('#list').querySelectorAll('[data-page]').forEach((x) => (x.onclick = () => { pageNo = +x.dataset.page; draw(); $('#list').scrollIntoView(); }));
      if ($('#unfocus')) $('#unfocus').onclick = () => { focus = null; pageNo = 0; draw(); };
      bindStatus($('#list'));
      if (!isMgr()) return;
      const picked = () => [...document.querySelectorAll('.pick:checked')].map((x) => x.value);
      const count = () => { const n = picked().length; $('#delsel').disabled = !n; $('#delsel').textContent = n ? `Delete selected (${n})` : 'Delete selected'; };
      $('#all').onchange = (e) => { document.querySelectorAll('.pick').forEach((x) => (x.checked = e.target.checked)); count(); };
      document.querySelectorAll('.pick').forEach((x) => (x.onchange = count));
      $('#delsel').onclick = async () => {
        const ids = picked();
        const n = D.deals.filter((d) => ids.includes(d.contact_id)).length;
        if (!confirm(`Permanently delete ${ids.length} lead(s), with ${n} deal(s) and all their documents, notes and tasks?\nThis cannot be undone.`)) return;
        let done = 0;
        if (!(await act(async () => { for (const id of ids) { await S.remove('contacts', id); done++; } }, `${ids.length} lead(s) deleted`))) toast(`Only ${done} of ${ids.length} deleted`, true);
      };
      $('#bulk').onchange = (e) => {
        const ids = [...document.querySelectorAll('.pick:checked')].map((x) => x.value), to = e.target.value;
        if (!ids.length || !to) return toast('Tick some leads first', true);
        act(async () => { for (const id of ids) await S.update('contacts', id, { assigned_agent_id: to }); }, `${ids.length} leads assigned`);
      };
    };
    draw();
    ['q', 'source', 'agent', 'status'].forEach((k) => { const x = $('#' + k); if (x) x.oninput = () => { filters[k] = x.value; pageNo = 0; draw(); }; });
    if ($('#add')) $('#add').onclick = () => contactForm();
    if (isMgr()) {
      $('#imp').onclick = () => $('#file').click();
      $('#file').onchange = (e) => importFile(e.target.files[0]);
    }
    document.querySelectorAll('[data-exp]').forEach((b) => (b.onclick = () => exportFile(b.dataset.exp)));
  }

  function contactForm(c = {}) {
    form(c.id ? 'Edit contact' : 'New lead', `
      <label>First name<input name="first_name" required value="${esc(c.first_name)}"></label>
      <label>Last name<input name="last_name" value="${esc(c.last_name)}"></label>
      ${me.role !== 'agent' || !c.id || c.created_by === me.id ? `<label>Type<select name="contact_type">${opts(TYPES, c.contact_type || 'survey')}</select></label>` : ''}
      ${me.role === 'agent' && c.id ? '<p class="muted">Only an Admin can change the other details.</p>' : `
      <label>Phone<input name="phone" value="${esc(c.phone)}"></label>
      <label>Email<input name="email" type="email" value="${esc(c.email)}"></label>
      <label>Lead source<select name="lead_source">${opts(sources(c.lead_source), c.lead_source)}</select></label>
      ${isMgr() ? `<label>Assigned to<select name="assigned_agent_id">${opts(agents(), c.assigned_agent_id)}</select></label>` : ''}
      <label>Tags<input name="tags" value="${esc(c.tags)}"></label>`}`,
    (v) => {
      if ('assigned_agent_id' in v) v.assigned_agent_id ||= null;
      if (!c.id && v.phone && D.contacts.some((x) => x.phone === v.phone.trim())) throw new Error('A lead with this phone already exists');
      return c.id ? S.update('contacts', c.id, v) : S.insert('contacts', v);
    });
  }

  const COLS = ['first_name', 'last_name', 'phone', 'email', 'contact_type', 'lead_source', 'tags'];
  async function importFile(file) {
    if (!file) return;
    try {
      const text = /\.(csv|txt|tsv)$/i.test(file.name);
      const wb = text ? XLSX.read((await file.text()).replace(/^\uFEFF/, ''), { type: 'string', raw: true }) : XLSX.read(await file.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false });
      const seen = new Set(D.contacts.map((c) => c.phone).filter(Boolean));
      const good = [];
      for (const r of rows) {
        const n = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase().replace(/[ -]+/g, '_'), String(v).trim()]));
        if (!n.first_name && n.name) [n.first_name, ...n.rest] = n.name.split(/\s+/), (n.last_name = n.rest.join(' '));
        if (!n.first_name || (n.phone && seen.has(n.phone))) continue;
        seen.add(n.phone);
        const c = Object.fromEntries(COLS.map((k) => [k, n[k] || (k === 'last_name' ? '' : null)]));
        c.contact_type = (c.contact_type || '').toLowerCase();
        if (!Object.hasOwn(TYPES, c.contact_type)) c.contact_type = 'client';
        good.push(c);
      }
      if (!good.length) return toast('No new rows. Columns needed: first_name (or name), phone. Duplicated phones are skipped.', true);
      if (!confirm(`Import ${good.length} leads (unassigned)? ${rows.length - good.length} rows skipped.`)) return;
      let done = 0;
      await act(async () => { for (let i = 0; i < good.length; i += 100) { const part = good.slice(i, i + 100); await S.insertMany('contacts', part); done += part.length; } }, `${good.length} leads imported`);
      if (done < good.length) toast(`Only ${done} of ${good.length} imported`, true);
    } catch (e) { toast('Could not read the file: ' + e.message, true); }
    finally { const f = $('#file'); if (f) f.value = ''; }
  }

  function exportFile(kind) {
    // A leading =,+,-,@ would run as a formula in Excel, so neutralise it.
    const safe = (v) => (/^[=+\-@\t\r]/.test(v || '') ? "'" + v : v || '');
    const rows = filtered().map((c) => ({ ...Object.fromEntries(COLS.map((k) => [k, safe(c[k])])), assigned_to: safe(userName(c.assigned_agent_id)), status: contactStatus(c)[0] }));
    if (!rows.length) return toast('Nothing to export', true);
    const ws = XLSX.utils.json_to_sheet(rows);
    if (kind === 'xlsx') { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Leads'); return XLSX.writeFile(wb, 'leads.xlsx'); }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF' + XLSX.utils.sheet_to_csv(ws, { FS: kind === 'txt' ? '\t' : ',' })], { type: 'text/plain;charset=utf-8' }));
    a.download = 'leads.' + kind; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function profile(el, id) {
    const c = byId('contacts', id);
    if (!c) return (el.innerHTML = '<div class="card">Contact not found, or not assigned to you.</div>');
    const deals = D.deals.filter((d) => d.contact_id === id);
    const docs = D.compliance_docs.filter((x) => deals.some((d) => d.id === x.deal_id));
    const acts = D.activities.filter((a) => a.contact_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const tasks = D.tasks.filter((t) => t.contact_id === id).sort((a, b) => a.done - b.done || a.due_at.localeCompare(b.due_at));
    const assets = D.assets.filter((a) => a.contact_id === id);
    const canEdit = me.role !== 'tc';
    el.innerHTML = `<div class="head"><div><h1>${esc(fullName(c))}</h1><span class="muted">${c.lead_status === 'signed' ? 'Client' : 'Lead'} assigned to ${esc(userName(c.assigned_agent_id))} · Type: ${esc(TYPES[c.contact_type])}</span></div>
      <div class="row">${canEdit ? `<button id="edit">${me.role !== 'agent' ? 'Edit' : c.created_by === me.id ? 'Edit name / type' : 'Edit name'}</button><button id="newdeal">+ Deal</button>` : ''}${c.lead_status === 'signed' ? '' : '<button id="task">+ Follow-up</button>'}${isMgr() ? '<button class="danger" id="del">Delete</button>' : ''}</div></div>
      <div class="card"><span class="muted">Status</span> ${statusSelect(c)} ${c.lead_source ? pill(c.lead_source) : ''} ${(c.tags || '').split(',').filter((t) => t.trim()).map((t) => pill(t.trim(), 'info')).join(' ')}
        <p>Phone: ${esc(c.phone) || '—'} &nbsp; Email: ${esc(c.email) || '—'} &nbsp; Last contact: ${when(c.last_contacted_at)}</p></div>
      <div class="card"><h2>Deals</h2>${deals.map((d) => `<p><a class="link" data-deal="${esc(d.id)}">${esc(d.title)}</a> ${pill(STAGES[d.stage])} ${money(d.deal_value)}</p>`).join('') || '<p class="muted">No deals yet.</p>'}</div>
      <div class="card table"><h2>Compliance documents</h2><table>${docs.map((x) => `<tr><td>${esc(x.doc_name)}<div class="muted">${esc(byId('deals', x.deal_id).title)}</div></td>
        <td>${pill(x.status.replace('_', ' '), { approved: 'good', rejected: 'bad', missing: 'warn', pending_review: 'info' }[x.status])}</td>
        <td>${/^https?:\/\//i.test(x.file_url || '') ? `<a class="link" target="_blank" rel="noopener" href="${esc(x.file_url)}">Open file</a>` : ''}</td>
        <td><button class="small" data-doc="${esc(x.id)}">Update</button></td></tr>`).join('')}</table></div>
      <div class="card"><h2>Follow-ups</h2>${tasks.map((t) => `<p><label style="display:inline;font-size:14px;color:inherit"><input type="checkbox" style="display:inline;width:auto" data-task="${esc(t.id)}" ${t.done ? 'checked' : ''}> ${esc(t.title)}</label> <span class="muted">${when(t.due_at)}</span> ${c.lead_status !== 'signed' && isLate(t) ? pill('overdue', 'bad') : ''}</p>`).join('') || '<p class="muted">No follow-ups.</p>'}</div>
      ${settings().assets_enabled ? `<div class="card"><h2>Properties / Policies / Portfolios</h2>${assets.map((a) => `<p>${pill(a.kind)} ${esc(a.name)} — ${money(a.value)} <span class="muted">${esc(a.status)}</span></p>`).join('') || '<p class="muted">None linked.</p>'}${canEdit ? '<button class="small" id="asset">+ Add</button>' : ''}</div>` : ''}
      <div class="card"><h2>Notes &amp; activity timeline</h2><form id="log" class="row"><select name="type">${opts({ call: 'Call', email: 'Email', sms: 'SMS / WhatsApp', meeting: 'Meeting', note: 'Note' })}</select>
        <input name="summary" required placeholder="What happened?" style="flex:1;min-width:200px"><button class="primary">Add Comment</button></form><br>
        <div class="timeline">${acts.map((a) => `<div>${pill(a.type.replace('_', ' '))} ${esc(a.summary)}<div class="muted">${when(a.created_at)} · ${esc(byId('users', a.user_id)?.name || 'System')}</div></div>`).join('') || '<p class="muted">No activity yet.</p>'}</div></div>`;
    bindStatus(el);
    $('#log').onsubmit = (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); act(() => S.insert('activities', { ...v, contact_id: id, user_id: me.id }), 'Comment added'); };
    if (canEdit) { $('#edit').onclick = () => contactForm(c); $('#newdeal').onclick = () => dealForm({ contact_id: id }); }
    if ($('#task')) $('#task').onclick = () => form('New follow-up', '<label>What to do<input name="title" required value="Follow-up call"></label><label>Due<input name="due_at" type="datetime-local" required></label>',
      (v) => S.insert('tasks', { title: v.title, due_at: new Date(v.due_at).toISOString(), contact_id: id, assigned_agent_id: c.assigned_agent_id, done: false }));
    if (isMgr()) $('#del').onclick = async () => { if (confirm('Delete this contact with all deals and history?') && (await act(() => S.remove('contacts', id), 'Deleted'))) location.hash = '#contacts'; };
    el.querySelectorAll('[data-task]').forEach((x) => (x.onchange = () => act(() => S.update('tasks', x.dataset.task, { done: x.checked }))));
    el.querySelectorAll('[data-deal]').forEach((x) => (x.onclick = () => dealForm(byId('deals', x.dataset.deal))));
    el.querySelectorAll('[data-doc]').forEach((x) => (x.onclick = () => {
      const doc = byId('compliance_docs', x.dataset.doc);
      const st = { missing: 'Missing', pending_review: 'Pending review', ...(me.role === 'agent' ? {} : { approved: 'Approved', rejected: 'Rejected' }) };
      form(doc.doc_name, `<label>Status<select name="status">${opts(st, doc.status)}</select></label><label>File link (https://…)<input name="file_url" type="url" value="${esc(doc.file_url)}"></label>`,
        (v) => S.update('compliance_docs', doc.id, { status: v.status, file_url: v.file_url || null }));
    }));
    if ($('#asset')) $('#asset').onclick = () => form('Add asset', `<label>Kind<select name="kind">${opts({ portfolio: 'Portfolio', policy: 'Policy', listing: 'Listing / Property' })}</select></label><label>Name<input name="name" required></label><label>Value (EGP)<input name="value" type="number" min="0" step="any" value="0"></label>`,
      (v) => S.insert('assets', { ...v, value: +v.value, contact_id: id, status: 'active' }));
  }

  // Moving to Closed Won / Lost may need a reason; the database enforces the same rules.
  async function move(d, stage) {
    if (!d || d.stage === stage) return;
    const patch = { stage };
    if (stage === 'closed_won' && (missingDocs(d).length || !D.compliance_docs.some((x) => x.deal_id === d.id && x.required))) {
      if (isMgr()) {
        const why = prompt(`${missingDocs(d).length} required document(s) are not approved.\nAdmin override: type the reason, or Cancel.`);
        if (!why?.trim()) return render();
        patch.gate_override_reason = why.trim();
      }
    }
    if (stage === 'closed_lost') { const why = prompt('Why was it lost?'); if (why === null) return render(); patch.lost_reason = why; }
    await act(() => S.update('deals', d.id, patch), 'Moved to ' + STAGES[stage]);
  }

  function dealForm(d = {}) {
    const people = Object.fromEntries(D.contacts.map((c) => [c.id, fullName(c)]));
    const lock = d.id && me.role === 'tc' ? 'readonly' : '';
    form(d.id ? 'Deal' : 'New deal', `
      <label>Title<input name="title" required value="${esc(d.title)}" ${lock}></label>
      ${d.id ? '' : `<label>Contact<select name="contact_id" required>${opts(people, d.contact_id)}</select></label>`}
      <label>Stage<select name="stage">${opts(STAGES, d.stage || 'new_lead')}</select></label>
      <label>Deal value / expected investment (EGP)<input name="deal_value" type="number" min="0" step="any" value="${esc(d.deal_value ?? 0)}" ${lock}></label>
      <label>Commission rate %<input name="commission_rate_pct" type="number" min="0" step="any" value="${esc(d.commission_rate_pct ?? 0)}" ${lock}></label>
      <label>Expected close<input name="expected_close_date" type="date" value="${esc(d.expected_close_date)}"></label>
      <label>Priority<select name="priority">${opts({ low: 'Low', medium: 'Medium', high: 'High' }, d.priority || 'medium')}</select></label>
      <label>Lost reason<input name="lost_reason" value="${esc(d.lost_reason)}"></label>
      ${isMgr() ? '<label>Compliance override reason (only if closing with unapproved documents)<input name="gate_override_reason"></label>' : ''}`,
    (v) => {
      const p = { ...v, deal_value: +v.deal_value, commission_rate_pct: +v.commission_rate_pct, expected_close_date: v.expected_close_date || null, lost_reason: v.lost_reason || null };
      if (!p.gate_override_reason) delete p.gate_override_reason;
      if (d.id) return S.update('deals', d.id, p);
      return S.insert('deals', { ...p, assigned_agent_id: byId('contacts', p.contact_id).assigned_agent_id });
    });
  }

  function pipeline(el) {
    const card = (d) => `<div class="deal" draggable="true" data-id="${esc(d.id)}"><a class="link" data-open="${esc(d.id)}">${esc(d.title)}</a>
      <div>${money(d.deal_value)} ${pill(d.priority, d.priority === 'high' ? 'bad' : '')}</div><div class="muted">${esc(userName(d.assigned_agent_id))} · close ${day(d.expected_close_date)}</div>
      ${stale(d) ? pill(`⚠ no activity ${settings().stale_days}+ days`, 'warn') : ''}<select data-move="${esc(d.id)}" aria-label="Stage">${opts(STAGES, d.stage)}</select></div>`;
    el.innerHTML = `<div class="head"><h1>Deal Pipeline</h1><div class="row">${me.role !== 'tc' ? '<button class="primary" id="add">+ Deal</button>' : ''}<button id="view">${listView ? 'Board view' : 'List view'}</button></div></div>
      ${listView ? `<div class="card table"><table><tr><th>Deal</th><th>Contact</th><th>Stage</th><th>Value</th><th>Est. commission</th><th>Agent</th><th>Close</th></tr>
        ${D.deals.map((d) => `<tr><td><a class="link" data-open="${esc(d.id)}">${esc(d.title)}</a> ${stale(d) ? pill('stale', 'warn') : ''}</td><td><a class="link" href="#contact/${esc(d.contact_id)}">${esc(fullName(byId('contacts', d.contact_id)))}</a></td>
          <td><select data-move="${esc(d.id)}">${opts(STAGES, d.stage)}</select></td><td>${money(d.deal_value)}</td><td>${money(d.estimated_gci)}</td><td>${esc(userName(d.assigned_agent_id))}</td><td>${day(d.expected_close_date)}</td></tr>`).join('')}</table></div>`
      : `<div class="board">${Object.entries(STAGES).map(([k, l]) => { const ds = D.deals.filter((d) => d.stage === k); return `<div class="col" data-stage="${k}"><h3>${l} (${ds.length})<div class="muted">${money(ds.reduce((s, d) => s + +d.deal_value, 0))}</div></h3>${ds.map(card).join('')}</div>`; }).join('')}</div>`}`;
    $('#view').onclick = () => { listView = !listView; render(); };
    if ($('#add')) $('#add').onclick = () => dealForm();
    el.querySelectorAll('[data-open]').forEach((x) => (x.onclick = () => dealForm(byId('deals', x.dataset.open))));
    el.querySelectorAll('[data-move]').forEach((x) => (x.onchange = () => move(byId('deals', x.dataset.move), x.value)));
    el.querySelectorAll('.deal').forEach((x) => (x.ondragstart = (e) => e.dataTransfer.setData('text/plain', x.dataset.id)));
    el.querySelectorAll('.col').forEach((col) => {
      col.ondragover = (e) => { e.preventDefault(); col.classList.add('over'); };
      col.ondragleave = () => col.classList.remove('over');
      col.ondrop = (e) => { e.preventDefault(); col.classList.remove('over'); move(byId('deals', e.dataTransfer.getData('text/plain')), col.dataset.stage); };
    });
  }

  function inventory(el) {
    el.innerHTML = `<div class="head"><h1>Inventory / Assets</h1></div><div class="card table"><table><tr><th>Name</th><th>Kind</th><th>Client</th><th>Value</th><th>Status</th></tr>
      ${D.assets.map((a) => `<tr><td>${esc(a.name)}</td><td>${pill(a.kind)}</td><td><a class="link" href="#contact/${esc(a.contact_id)}">${esc(fullName(byId('contacts', a.contact_id)))}</a></td><td>${money(a.value)}</td><td>${esc(a.status)}</td></tr>`).join('')}</table>
      <p class="muted">Add assets from a contact's profile.</p></div>`;
  }

  const cairoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  const num = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  let printMonth = '', printAgent = '';

  async function dailyPrint(el) {
    if (me.role === 'tc') return dashboard(el);
    let done = false;
    try { done = await S.printedToday(); } catch (e) { toast(e.message, true); }
    if (route().page !== 'print') return;
    const today = cairoToday();
    printMonth ||= today.slice(0, 7);
    // Super Admins and Admins count as agents here.
    const people = D.users.filter((u) => (u.role !== 'tc' && u.status === 'active') || D.daily_prints.some((r) => r.user_id === u.id && r.day.startsWith(printMonth)));
    const month = D.daily_prints.filter((r) => r.day.startsWith(printMonth));
    const records = month.filter((r) => !printAgent || r.user_id === printAgent).sort((a, b) => b.day.localeCompare(a.day) || userName(a.user_id).localeCompare(userName(b.user_id)));
    const sum = (rows) => rows.reduce((s, r) => s + +r.value, 0);
    const summary = people.map((u) => { const rs = month.filter((r) => r.user_id === u.id); return { u, days: rs.length, total: sum(rs), today: D.daily_prints.some((r) => r.user_id === u.id && r.day === today) }; }).sort((a, b) => b.total - a.total);
    el.innerHTML = `<div class="head"><h1>Daily Print</h1></div>
      <div class="card"><h2>Today, ${day(today)}</h2><p>${done ? pill('Saved for today', 'good') + ' <span class="muted">Saving again replaces it.</span>' : pill('Not entered yet', 'warn')}</p>
        <form id="print" class="row"><input name="value" type="number" min="0" step="any" required placeholder="The print"><button class="primary">Save</button></form></div>
      ${!isMgr() ? '' : `<div class="card table"><div class="head"><h2>Monthly totals</h2><div class="row"><input type="month" id="pmonth" value="${esc(printMonth)}"><button id="pexp">Export Excel</button></div></div>
        <table><tr><th>Agent</th><th>Days entered</th><th>Month total</th><th>Today</th></tr>
        ${summary.map((x) => `<tr><td>${esc(x.u.name)}</td><td>${x.days}</td><td><b>${num(x.total)}</b></td><td>${x.today ? pill('entered', 'good') : pill('missing', 'warn')}</td></tr>`).join('')}
        <tr><th>All</th><th>${month.length}</th><th>${num(sum(month))}</th><th></th></tr></table></div>
      <div class="card table"><div class="head"><h2>Daily records</h2><div class="row"><select id="pagent">${opts({ '': 'All agents', ...Object.fromEntries(people.map((u) => [u.id, u.name])) }, printAgent)}</select><button id="padd">+ Add missed day</button></div></div>
        <table><tr><th>Date</th><th>Agent</th><th>Print</th><th></th></tr>
        ${records.map((r) => `<tr><td>${day(r.day)}</td><td>${esc(userName(r.user_id))}</td><td>${num(r.value)}</td><td><button class="small" data-print="${esc(r.id)}">Edit</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No records this month.</td></tr>'}</table></div>`}`;
    $('#print').onsubmit = (e) => { e.preventDefault(); act(() => S.submitPrint(Number(e.target.value.value)), "Today's print saved"); };
    if (!isMgr()) return;
    $('#pmonth').onchange = (e) => { if (e.target.value) { printMonth = e.target.value; render(); } };
    $('#pagent').onchange = (e) => { printAgent = e.target.value; render(); };
    $('#padd').onclick = () => form('Add a record', `<label>Agent<select name="user_id" required>${opts(Object.fromEntries(people.map((u) => [u.id, u.name])), printAgent || people[0]?.id)}</select></label>
      <label>Date<input name="day" type="date" max="${today}" required></label><label>The print<input name="value" type="number" min="0" step="any" required></label>`,
      (v) => { if (D.daily_prints.some((r) => r.user_id === v.user_id && r.day === v.day)) throw new Error('That day already has a record. Use Edit.'); return S.insert('daily_prints', { ...v, value: Number(v.value) }); });
    el.querySelectorAll('[data-print]').forEach((x) => (x.onclick = () => { const r = byId('daily_prints', x.dataset.print);
      form(`${userName(r.user_id)} · ${day(r.day)}`, `<label>The print<input name="value" type="number" min="0" step="any" required value="${esc(r.value)}"></label>`, (v) => S.update('daily_prints', r.id, { value: Number(v.value) })); }));
    $('#pexp').onclick = () => {
      const safe = (v) => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary.map((x) => ({ agent: safe(x.u.name), days_entered: x.days, month_total: x.total }))), 'Totals');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(month.map((r) => ({ date: r.day, agent: safe(userName(r.user_id)), print: +r.value }))), 'Records');
      XLSX.writeFile(wb, `print-${printMonth}.xlsx`);
    };
  }

  let clientFilter = '';
  // Admins see every signed client; an agent sees only those assigned to them.
  function signedClients(el) {
    if (me.role === 'tc') return dashboard(el);
    const all = D.contacts.filter((c) => c.lead_status === 'signed').map((c) => {
      const won = D.deals.filter((d) => d.contact_id === c.id && d.stage === 'closed_won');
      const note = D.activities.filter((a) => a.contact_id === c.id && a.type !== 'status_change').sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      return { c, note, status: D.client_statuses.find((r) => r.contact_id === c.id)?.status || 'active', value: won.reduce((s, d) => s + +d.deal_value, 0) };
    }).sort((a, b) => String(b.c.signed_at).localeCompare(String(a.c.signed_at)));
    const rows = all.filter((x) => !isMgr() || !clientFilter || x.status === clientFilter);
    el.innerHTML = `<div class="head"><h1>Signed Clients</h1>${isMgr() ? `<select id="cf">${opts({ '': `All (${all.length})`, ...Object.fromEntries(Object.entries(CSTAT).map(([k, l]) => [k, `${l} (${all.filter((x) => x.status === k).length})`])) }, clientFilter)}</select>` : ''}</div>
      <div class="card table"><table><tr><th>Client</th><th>Phone</th><th>Signed</th><th>Value</th><th>Last comment</th>${isMgr() ? '<th>Follow-up agent</th><th>Status</th>' : ''}${isSuper() ? '<th></th>' : ''}</tr>
      ${rows.map((x) => `<tr><td><a class="link" href="#contact/${esc(x.c.id)}">${esc(fullName(x.c))}</a></td><td>${esc(x.c.phone)}</td><td>${day(x.c.signed_at)}</td><td>${money(x.value)}</td>
        <td>${x.note ? `${esc(x.note.summary)}<div class="muted">${when(x.note.created_at)}</div>` : ''}<a class="link" href="#contact/${esc(x.c.id)}">Add comment</a></td>
        ${isMgr() ? `<td><select data-assign="${esc(x.c.id)}" aria-label="Follow-up agent">${opts(agents(), x.c.assigned_agent_id)}</select></td>
        <td><select class="cstat ${x.status}" data-cs="${esc(x.c.id)}" aria-label="Status">${opts(CSTAT, x.status)}</select></td>` : ''}${isSuper() ? `<td><button class="small danger" data-del="${esc(x.c.id)}">Delete</button></td>` : ''}</tr>`).join('') || `<tr><td colspan="8" class="muted">${isMgr() ? 'No signed clients here yet.' : 'No signed clients are assigned to you.'}</td></tr>`}</table></div>`;
    if (!isMgr()) return;
    $('#cf').onchange = (e) => { clientFilter = e.target.value; render(); };
    el.querySelectorAll('[data-del]').forEach((x) => (x.onclick = () => {
      const c = byId('contacts', x.dataset.del);
      if (confirm(`Permanently delete signed client ${fullName(c)}, with all deals, documents, comments and follow-ups?\nThis cannot be undone.`)) act(() => S.remove('contacts', c.id), 'Client deleted');
    }));
    el.querySelectorAll('[data-assign]').forEach((x) => (x.onchange = () => act(() => S.update('contacts', x.dataset.assign, { assigned_agent_id: x.value || null }), 'Follow-up agent saved')));
    el.querySelectorAll('[data-cs]').forEach((x) => (x.onchange = () => {
      const rec = D.client_statuses.find((r) => r.contact_id === x.dataset.cs);
      act(() => (rec ? S.update('client_statuses', rec.id, { status: x.value }) : S.insert('client_statuses', { contact_id: x.dataset.cs, status: x.value })), 'Status updated');
    }));
  }

  // ---- team performance (Super Admin and Admin) ----
  let teamMonth = '';
  const KPIS = [['print_target', 'print', 'Monthly print'], ['comments_target', 'comments', 'Comments added'], ['followups_target', 'followups', 'Follow-ups done'], ['signed_target', 'signed', 'Clients signed'], ['max_late', 'late', 'Late follow-ups (max)']];
  function agentStats(u, month) {
    const inMonth = (v) => !!v && ymd(v).slice(0, 7) === month;
    const current = month === ymd(Date.now()).slice(0, 7);
    const mine = D.contacts.filter((c) => c.assigned_agent_id === u.id);
    // A signature is credited to the agent who signed; otherwise to the assigned agent.
    const credit = (c) => (byId('users', c.signed_by)?.role === 'agent' ? c.signed_by : c.assigned_agent_id);
    const prints = D.daily_prints.filter((r) => r.user_id === u.id);
    const actual = {
      print: prints.filter((r) => r.day.startsWith(month)).reduce((s, r) => s + +r.value, 0),
      comments: D.activities.filter((a) => a.user_id === u.id && a.type !== 'status_change' && inMonth(a.created_at)).length,
      followups: D.tasks.filter((t) => t.assigned_agent_id === u.id && t.done && inMonth(t.due_at)).length,
      signed: D.contacts.filter((c) => c.lead_status === 'signed' && inMonth(c.signed_at) && credit(c) === u.id).length,
      late: current ? openTasks().filter((t) => t.assigned_agent_id === u.id && isLate(t)).length : null,
    };
    const std = D.kpi_standards[0] || {};
    const kpis = KPIS.map(([col, key, label]) => {
      const target = std[col] == null ? null : +std[col], value = actual[key];
      const ratio = target == null || value == null ? null : key === 'late' ? (value <= target ? 1 : 0) : Math.min(value / target, 1);
      return { key, label, target, value, ratio };
    });
    const scored = kpis.filter((k) => k.ratio != null);
    return { u, prints, actual, kpis, leads: mine.filter((c) => c.lead_status !== 'signed'), signedNow: mine.filter((c) => c.lead_status === 'signed').length,
      score: scored.length ? Math.round((scored.reduce((s, k) => s + k.ratio, 0) / scored.length) * 100) : null };
  }
  const tone = (p) => (p >= 90 ? 'good' : p >= 70 ? 'warn' : 'bad');
  const bar = (p) => `<div class="bar ${tone(p)}"><i style="width:${p}%"></i></div>`;
  const scoreCell = (p) => (p == null ? '<span class="muted">No standards yet</span>' : `${pill(`${p}% · ${p >= 90 ? 'Excellent' : p >= 70 ? 'Good' : 'Needs work'}`, tone(p))}${bar(p)}`);

  function standardsForm() {
    const s = D.kpi_standards[0] || {};
    const field = (col, label) => `<label>${label}<input name="${col}" type="number" min="${col === 'max_late' ? 0 : 1}" step="${col === 'print_target' ? 'any' : 1}" value="${esc(s[col] ?? '')}" placeholder="Not measured"></label>`;
    form('KPI standards (per agent, per month)', `<p class="muted">Leave a field empty to leave it out of the score.</p>${field('print_target', 'Monthly print target')}${field('comments_target', 'Comments per month')}${field('followups_target', 'Follow-ups done per month')}${field('signed_target', 'Clients signed per month')}${field('max_late', 'Most late follow-ups allowed')}`,
      (v) => S.update('kpi_standards', 1, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : +x]))));
  }

  function team(el, id) {
    if (!isMgr()) return dashboard(el);
    const today = ymd(Date.now());
    teamMonth ||= today.slice(0, 7);
    const people = D.users.filter((u) => u.role !== 'tc' && u.status === 'active');
    const u = people.find((x) => x.id === id);
    const controls = `<div class="row"><input type="month" id="tmonth" value="${teamMonth}">${isSuper() ? '<button class="primary" id="std">Set KPI standards</button>' : ''}</div>`;
    if (!u) {
      const rows = people.map((p) => agentStats(p, teamMonth)).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.actual.print - a.actual.print);
      el.innerHTML = `<div class="head"><h1>Team Performance</h1>${controls}</div>
        <div class="card table"><table><tr><th>Agent</th><th>Leads</th><th>Month print</th><th>Comments</th><th>Follow-ups done</th><th>Signed</th><th>Late now</th><th>KPI score</th></tr>
        ${rows.map((x) => `<tr><td>${avatar(x.u.name)} <a class="link" href="#team/${esc(x.u.id)}">${esc(x.u.name)}</a></td><td>${x.leads.length}</td><td><b>${num(x.actual.print)}</b></td><td>${x.actual.comments}</td><td>${x.actual.followups}</td><td>${x.actual.signed}</td><td>${x.actual.late ?? '—'}</td><td>${scoreCell(x.score)}</td></tr>`).join('')}</table></div>
        <p class="muted">Select an agent to see their leads, daily print, KPI and calendar.</p>`;
    } else {
      const x = agentStats(u, teamMonth);
      const [y, m] = teamMonth.split('-').map(Number);
      const days = [...Array(new Date(y, m, 0).getDate())].map((_, i) => `${teamMonth}-${String(i + 1).padStart(2, '0')}`);
      const printOn = Object.fromEntries(x.prints.map((r) => [r.day, +r.value]));
      const months = [...new Set([...x.prints.map((r) => r.day.slice(0, 7)), teamMonth])].sort().reverse();
      const tasks = D.tasks.filter((t) => t.assigned_agent_id === u.id && !isSigned(t) && ymd(t.due_at).startsWith(teamMonth)).sort(byDue);
      const blank = new Date(y, m - 1, 1).getDay();
      el.innerHTML = `<div class="head"><div><a class="link" href="#team">‹ All agents</a><h1>${avatar(u.name)} ${esc(u.name)}</h1></div>${controls}</div>
        <div class="card"><div class="head"><h2>KPI for ${new Date(y, m - 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' })}</h2><div style="min-width:200px">${scoreCell(x.score)}</div></div>
          <div class="grid">${x.kpis.map((k) => `<div class="metric"><span class="muted">${k.label}</span><b>${k.value == null ? '—' : num(k.value)}${k.target == null ? '' : `<small> / ${num(k.target)}</small>`}</b>${k.ratio == null ? '<span class="muted">not scored</span>' : bar(Math.round(k.ratio * 100))}</div>`).join('')}</div></div>
        <div class="card table"><h2>Leads assigned (${x.leads.length}) <span class="muted">+ ${x.signedNow} signed client(s)</span></h2><div class="scroll"><table><tr><th>Lead</th><th>Phone</th><th>Status</th><th>Last contact</th></tr>
          ${x.leads.map((c) => `<tr><td><a class="link" href="#contact/${esc(c.id)}">${esc(fullName(c))}</a></td><td>${esc(c.phone)}</td><td>${pill(...contactStatus(c))}</td><td>${when(c.last_contacted_at)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No leads assigned.</td></tr>'}</table></div></div>
        <div class="two"><div class="card table"><h2>Daily print: total ${num(x.actual.print)}</h2><div class="scroll"><table><tr><th>Day</th><th>Print</th></tr>
          ${days.map((d) => `<tr><td>${new Date(d + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}</td><td>${d in printOn ? `<b>${num(printOn[d])}</b>` : '<span class="muted">—</span>'}</td></tr>`).join('')}</table></div></div>
        <div class="card table"><h2>Total each month</h2><table><tr><th>Month</th><th>Days entered</th><th>Total</th></tr>
          ${months.map((mm) => { const rs = x.prints.filter((r) => r.day.startsWith(mm)); return `<tr><td>${new Date(mm + '-15').toLocaleString('en-GB', { month: 'long', year: 'numeric' })}</td><td>${rs.length}</td><td><b>${num(rs.reduce((s, r) => s + +r.value, 0))}</b></td></tr>`; }).join('')}</table></div></div>
        <div class="card"><h2>Calendar review: ${tasks.filter((t) => t.done).length} done · ${tasks.filter(isLate).length} late · ${tasks.filter((t) => !t.done && !isLate(t)).length} upcoming</h2>
          <div class="split"><div class="cal">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="dow">${d}</div>`).join('')}${'<div></div>'.repeat(blank)}
            ${days.map((d) => { const ts = tasks.filter((t) => ymd(t.due_at) === d), c = (f) => ts.filter(f).length; return `<div class="cell ${d === today ? 'today' : ''}"><b>${+d.slice(8)}</b>${c((t) => t.done) ? `<span class="chip ok">${c((t) => t.done)} done</span>` : ''}${c(isLate) ? `<span class="chip late">${c(isLate)} late</span>` : ''}${c((t) => !t.done && !isLate(t)) ? `<span class="chip">${c((t) => !t.done && !isLate(t))} due</span>` : ''}</div>`; }).join('')}</div>
          <div class="list">${tasks.map((t) => taskItem(t, false)).join('') || '<p class="muted">No follow-ups this month.</p>'}</div></div></div>`;
    }
    $('#tmonth').onchange = (e) => { if (e.target.value) { teamMonth = e.target.value; render(); } };
    if ($('#std')) $('#std').onclick = standardsForm;
  }

  function admin(el) {
    if (!isMgr()) return dashboard(el);
    const s = settings();
    el.innerHTML = `<div class="head"><h1>Admin &amp; Settings</h1>${isSuper() ? '<button class="primary" id="adduser">+ Team member</button>' : ''}</div>
      <div class="card table"><h2>Team</h2><table><tr><th>Name</th><th>Email</th><th>Role</th><th>License</th><th>Status</th><th></th></tr>
        ${D.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${ROLES[u.role]}</td><td>${esc(u.license_number)}</td><td>${pill(u.status, u.status === 'active' ? 'good' : 'bad')}</td>
          <td>${isSuper() ? `<button class="small" data-u="${esc(u.id)}">Edit</button> <button class="small" data-pw="${esc(u.id)}">Reset password</button> ${u.id !== me.id ? `<button class="small danger" data-rm="${esc(u.id)}">Delete</button>` : ''}` : ''}</td></tr>`).join('')}</table></div>
      <div class="card"><h2>Lead sources</h2><div class="row">${D.lead_sources.map((x) => `<span class="pill">${esc(x.name)} <a class="link" data-src="${esc(x.id)}">×</a></span>`).join('')}</div>
        <br><form id="src" class="row"><input name="name" required placeholder="New source"><button>Add</button></form></div>
      <div class="card"><h2>Follow-up rules</h2><form id="rules">
        <label>"Initial Outreach" task due after (hours)<input name="followup_hours" type="number" min="1" value="${s.followup_hours}"></label>
        <label>Flag a deal as stale after (days without activity)<input name="stale_days" type="number" min="1" value="${s.stale_days}"></label>
        <label>Required documents for new deals (one per line)<textarea name="required_docs" rows="6">${esc(s.required_docs.join('\n'))}</textarea></label>
        <label>Inventory / Assets screen<select name="assets_enabled">${opts({ yes: 'Shown', no: 'Hidden' }, s.assets_enabled ? 'yes' : 'no')}</select></label>
        <button class="primary">Save rules</button></form></div>
      ${S.demo ? '<button id="reset">Reset demo data</button>' : ''}`;
    $('#src').onsubmit = (e) => { e.preventDefault(); act(() => S.insert('lead_sources', { name: e.target.name.value.trim() })); };
    $('#rules').onsubmit = (e) => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
      act(() => S.update('app_settings', 1, { followup_hours: +v.followup_hours, stale_days: +v.stale_days, assets_enabled: v.assets_enabled === 'yes', required_docs: v.required_docs.split('\n').map((x) => x.trim()).filter(Boolean) }), 'Rules saved'); };
    el.querySelectorAll('[data-src]').forEach((x) => (x.onclick = () => act(() => S.remove('lead_sources', x.dataset.src))));
    if (S.demo) $('#reset').onclick = () => { S.reset(); loginScreen(); };
    if (!isSuper()) return;
    const pwField = '<label>Password (8+ characters)<input name="password" type="text" minlength="8" required></label>';
    $('#adduser').onclick = () => form('New team member', `<label>Name<input name="name" required></label><label>Email<input name="email" type="email" required></label>${S.demo ? '' : pwField}
      <label>Role<select name="role">${opts(ROLES, 'agent')}</select></label><label>License number<input name="license_number"></label>`, (v) => S.manageUser({ action: 'create', ...v }));
    el.querySelectorAll('[data-u]').forEach((x) => (x.onclick = () => { const u = byId('users', x.dataset.u);
      form('Edit team member', `<label>Name<input name="name" required value="${esc(u.name)}"></label><label>License number<input name="license_number" value="${esc(u.license_number)}"></label>
        <label>Role<select name="role">${opts(ROLES, u.role)}</select></label><label>Status<select name="status">${opts({ active: 'Active', inactive: 'Inactive' }, u.status)}</select></label>`, (v) => S.update('users', u.id, v)); }));
    el.querySelectorAll('[data-pw]').forEach((x) => (x.onclick = () => S.demo ? toast('Passwords are not used in demo mode', true) : form('Set a new password', pwField, (v) => S.manageUser({ action: 'password', id: x.dataset.pw, ...v }))));
    el.querySelectorAll('[data-rm]').forEach((x) => (x.onclick = () => confirm('Delete this account? Their leads become Unassigned.') && act(() => S.manageUser({ action: 'delete', id: x.dataset.rm }), 'Deleted')));
  }

  window.addEventListener('hashchange', () => { if (!['contacts', 'contact'].includes(route().page)) focus = null; $('#drawer').hidden = true; if (route().page !== 'dashboard') $('#remind').hidden = true; if (D && me) refresh(); });
  refresh().catch((e) => { loginScreen(); toast(e.message, true); });
})();
