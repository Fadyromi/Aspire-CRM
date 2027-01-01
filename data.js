/* © 2026 Eng. Fady M Haroun. All rights reserved. */
// Data layer: the same small interface for Supabase (real) and Demo (browser only).
(function () {
  const TABLES = ['users', 'lead_sources', 'app_settings', 'contacts', 'deals', 'activities', 'compliance_docs', 'tasks', 'assets', 'daily_prints', 'client_statuses', 'kpi_standards', 'seminars', 'seminar_people', 'documents'];
  const cfg = window.CRM_CONFIG || {};

  function supabaseStore() {
    const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
    const changed = (r) => { const d = must(r); if (!d.length) throw new Error('Not allowed'); return d[0]; };
    async function all(t) {
      let out = [];
      for (let from = 0; ; from += 1000) {
        const page = must(await sb.from(t).select('*').order('id').range(from, from + 999));
        out = out.concat(page);
        if (page.length < 1000) return out;
      }
    }
    return {
      demo: false,
      async userId() { return (await sb.auth.getSession()).data.session?.user.id || null; },
      async login(email, password) { must(await sb.auth.signInWithPassword({ email, password })); },
      async logout() { await sb.rpc('session_end'); await sb.auth.signOut(); },
      async ping() { must(await sb.rpc('session_ping')); },
      async sessions(from, to) {
        let out = [];
        for (let i = 0; ; i += 1000) {
          const page = must(await sb.from('user_sessions').select('*').gte('started_at', from).lt('started_at', to).order('started_at', { ascending: false }).order('id').range(i, i + 999));
          out = out.concat(page);
          if (page.length < 1000) return out;
        }
      },
      async changePassword(password) { must(await sb.auth.updateUser({ password })); },
      async load() { const rows = await Promise.all(TABLES.map(all)); return Object.fromEntries(TABLES.map((t, i) => [t, rows[i]])); },
      async insert(t, row) { return changed(await sb.from(t).insert(row).select()); },
      async insertMany(t, rows) { changed(await sb.from(t).insert(rows).select('id')); },
      async update(t, id, patch) { return changed(await sb.from(t).update(patch).eq('id', id).select()); },
      // Leads go to the Recycle Bin instead of being erased.
      async remove(t, id) { if (t === 'contacts') return void must(await sb.rpc('trash_lead', { p: id })); changed(await sb.from(t).delete().eq('id', id).select()); },
      // Files sit in a private bucket. Clients get a link that works for 30 days.
      async uploadDoc(file, name, ext, type) {
        const path = `${crypto.randomUUID()}.${ext}`;
        must(await sb.storage.from('documents').upload(path, file, { contentType: type }));
        try { changed(await sb.from('documents').insert({ name, path, size: file.size }).select()); }
        catch (e) { await sb.storage.from('documents').remove([path]); throw e; }
      },
      async removeDoc(doc) {
        changed(await sb.from('documents').delete().eq('id', doc.id).select());
        must(await sb.storage.from('documents').remove([doc.path]));
      },
      async docLink(doc) {
        const ext = doc.path.split('.').pop();
        return must(await sb.storage.from('documents').createSignedUrl(doc.path, 30 * 86400, { download: `${doc.name}.${ext}` })).signedUrl;
      },
      async merge(keep, dup) { must(await sb.rpc('merge_leads', { p_keep: keep, p_dup: dup })); },
      async deleteComment(id) { must(await sb.rpc('delete_comment', { p: id })); },
      async setPhoto(photo) { must(await sb.rpc('set_my_photo', { p: photo })); },
      async bin() { return must(await sb.rpc('deleted_leads')); },
      async restore(id) { must(await sb.rpc('restore_lead', { p: id })); },
      async purge(id) { must(await sb.rpc('purge_lead', { p: id })); },
      async submitPrint(value) { must(await sb.rpc('submit_print', { p_value: value })); },
      async printedToday() { return must(await sb.rpc('printed_today')); },
      async manageUser(body) {
        const { data, error } = await sb.functions.invoke('manage-users', { body });
        if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (e) {} throw new Error(m); }
        if (data?.error) throw new Error(data.error);
      },
    };
  }

  // Demo mode imitates the database rules so you can try each role. It is NOT secure.
  function demoStore() {
    const KEY = 'bbb-crm-demo-v1';
    const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    const now = () => new Date().toISOString();
    const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
    let db, me = null;
    try { db = JSON.parse(localStorage.getItem(KEY)); me = localStorage.getItem(KEY + '-me'); } catch (e) {}
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); me ? localStorage.setItem(KEY + '-me', me) : localStorage.removeItem(KEY + '-me'); } catch (e) {} };
    const row = (t, o) => { const r = { id: uid(), created_at: now(), updated_at: now(), ...o }; db[t].push(r); return r; };
    const find = (t, id) => db[t].find((r) => r.id === id);
    const user = () => db.users.find((u) => u.id === me && u.status === 'active');
    const role = () => user()?.role;
    const manager = () => ['super_admin', 'admin'].includes(role());
    const tcSees = (d) => !find('contacts', d.contact_id)?.private && (!['closed_won', 'closed_lost'].includes(d.stage) || d.closed_at > ago(30));
    const seesDeal = (d) => !!d && (manager() || (role() === 'agent' && d.created_by === me && d.assigned_agent_id === me) || (role() === 'tc' && tcSees(d)));
    const seesContact = (c) => !!c && (manager() || (role() === 'agent' && c.assigned_agent_id === me) || (role() === 'tc' && db.deals.some((d) => d.contact_id === c.id && tcSees(d))));
    const deny = (m) => { throw new Error(m || 'Not allowed'); };

    function addDeal(o) {
      const d = row('deals', { stage: 'new_lead', deal_value: 0, commission_rate_pct: 0, priority: 'medium', last_activity_at: now(), ...o });
      d.estimated_gci = Math.round(d.deal_value * d.commission_rate_pct) / 100;
      d.closed_at = d.stage.startsWith('closed') ? d.closed_at || now() : null;
      db.app_settings[0].required_docs.forEach((n) => row('compliance_docs', { deal_id: d.id, doc_name: n, required: true, status: 'missing' }));
      return d;
    }
    function addContact(o) {
      const c = row('contacts', { contact_type: 'survey', lead_status: 'new', ...o });
      row('tasks', { contact_id: c.id, assigned_agent_id: c.assigned_agent_id, title: 'Initial Outreach', done: false, due_at: new Date(Date.now() + db.app_settings[0].followup_hours * 36e5).toISOString() });
      return c;
    }
    function addActivity(a) {
      const r = row('activities', a);
      if (['call', 'email', 'sms', 'meeting'].includes(r.type)) {
        const c = find('contacts', r.contact_id);
        c.last_contacted_at = r.created_at;
        if (c.lead_status === 'new') c.lead_status = 'contacted';
      }
      db.deals.filter((d) => (r.deal_id ? d.id === r.deal_id : d.contact_id === r.contact_id)).forEach((d) => (d.last_activity_at = r.created_at));
      return r;
    }

    function seed() {
      db = Object.fromEntries(TABLES.map((t) => [t, []]));
      const person = (id, name, email, r) => db.users.push({ id, name, email, role: r, status: 'active', license_number: '' });
      person('u1', 'Managing Broker', 'manager@demo.local', 'super_admin');
      person('u2', 'Demo Agent', 'agent@demo.local', 'agent');
      person('u3', 'Demo Coordinator', 'tc@demo.local', 'tc');
      db.app_settings.push({ id: 1, stale_days: 7, followup_hours: 2, assets_enabled: true, required_docs: ['National ID copy', 'Account opening agreement', 'KYC / investor profile', 'Risk disclosure acknowledgement', 'Unified investor code (MCDR)'] });
      ['Facebook ad', 'Facebook reel', 'Seminar', 'WhatsApp', 'Referral', 'Website', 'Walk-in', 'Data Mining'].forEach((name) => row('lead_sources', { name }));
      const names = ['Ahmed Hassan', 'Mona Adel', 'Karim Samir', 'Sara Mahmoud', 'Omar Fathy', 'Nour Ibrahim', 'Youssef Nabil', 'Hala Mostafa', 'Tamer Ezzat', 'Dina Sherif', 'Mahmoud Gamal', 'Rania Fouad', 'Hossam Ali', 'Laila Kamal', 'Amr Zaki'];
      const src = ['Facebook ad', 'Facebook reel', 'Seminar', 'WhatsApp', 'Referral', 'Website'];
      const stages = ['new_lead', 'contacted', 'qualified', 'proposal', 'under_contract', 'compliance_review', 'closed_won', 'closed_lost', 'closed_won', 'qualified'];
      names.forEach((n, i) => {
        const [first_name, last_name] = n.split(' ');
        const agent = i < 11 ? 'u2' : i < 13 ? 'u1' : null;
        const c = addContact({ first_name, last_name, email: `lead${i + 1}@example.com`, phone: '0100000' + String(i + 1).padStart(4, '0'), lead_source: src[i % 6], assigned_agent_id: agent, tags: i % 3 === 2 ? 'high net worth' : 'first-time investor' });
        if (i >= 10) return;
        const d = addDeal({ title: first_name + ' - investment account', contact_id: c.id, assigned_agent_id: 'u2', stage: stages[i], deal_value: 50000 * (i + 1), commission_rate_pct: 0.5, priority: ['low', 'medium', 'high'][i % 3], expected_close_date: new Date(Date.now() + i * 3 * 864e5).toISOString().slice(0, 10), lost_reason: stages[i] === 'closed_lost' ? 'Kept savings in bank certificates' : null, closed_at: i === 8 ? ago(40) : null });
        const docs = db.compliance_docs.filter((x) => x.deal_id === d.id);
        if (d.stage === 'closed_won') Object.assign(c, { lead_status: 'signed', signed_at: d.closed_at });
        if (d.stage === 'closed_won') docs.forEach((x) => (x.status = 'approved'));
        if (d.stage === 'compliance_review') docs[0].status = 'pending_review';
        if (i === 1 || i === 4) d.last_activity_at = ago(10);
        else addActivity({ contact_id: c.id, deal_id: d.id, user_id: 'u2', type: 'call', summary: 'Introduced free app and technical analysis' });
      });
      row('assets', { contact_id: db.contacts[6].id, kind: 'portfolio', name: 'EGX portfolio', value: 350000, status: 'active' });
      me = null; save();
    }
    if (!db) seed();
    db.daily_prints ||= [];
    db.user_sessions ||= [];
    const liveSession = () => db.user_sessions.find((s) => s.user_id === me && !s.ended_at && Date.now() - new Date(s.last_seen_at) < 3e5);
    db.client_statuses ||= [];
    db.kpi_standards ||= [];
    const ensureKpi = () => { if (!db.kpi_standards.length) db.kpi_standards.push({ id: 1, print_target: null, comments_target: null, followups_target: null, signed_target: null, max_late: null }); };
    ensureKpi();
    const ensureSource = () => { if (!db.lead_sources.some((s) => s.name === 'Data Mining')) row('lead_sources', { name: 'Data Mining' }); };
    ensureSource();
    db.bin ||= [];
    db.seminars ||= [];
    db.seminar_people ||= [];
    db.app_settings[0] = {
      pipeline_enabled: true, signup_enabled: false, quiet_days: 5,
      wa_templates: [
        { name: 'Welcome', text: 'أهلاً {name}، معك {agent} من أسباير للأوراق المالية. يسعدنا اهتمامك بالاستثمار في البورصة المصرية. متى يناسبك أن نتواصل؟' },
        { name: 'Free technical analysis', text: 'أهلاً {name}، في أسباير نقدم التحليل الفني مجاناً مع تطبيق وموقع مجانيين. هل تحب أن أشرح لك كيف تستفيد منها؟' },
        { name: 'Seminar invitation', text: 'أهلاً {name}، يسعدنا دعوتك لندوتنا القادمة عن الاستثمار في البورصة المصرية. هل تحب أن نرسل لك التفاصيل؟' },
      ],
      ...db.app_settings[0],
    };
    const HISTORY = ['deals', 'activities', 'tasks', 'assets', 'seminar_people'];
    const emptyOld = () => (db.bin = db.bin.filter((x) => Date.now() - new Date(x.deleted_at) < 30 * 864e5));
    const setStatus = (c, v) => {
      const from = c.lead_status;
      Object.assign(c, { lead_status: v, signed_at: v === 'signed' ? c.signed_at || now() : null, signed_by: v === 'signed' ? me : null });
      if (v === 'contacted') db.deals.forEach((d) => { if (d.contact_id === c.id && d.stage === 'new_lead') d.stage = 'contacted'; });
      if (from !== v) row('activities', { contact_id: c.id, user_id: me, type: 'status_change', summary: `Status: ${from} → ${v}`.replace(/_/g, ' ') });
    };
    const backfill = () => db.contacts.forEach((c) => {
      if (c.lead_status) return;
      const won = db.deals.find((d) => d.contact_id === c.id && d.stage === 'closed_won');
      Object.assign(c, { lead_status: won ? 'signed' : c.last_contacted_at ? 'contacted' : 'new', signed_at: won?.closed_at || null });
    });
    const addDocs = () => { db.documents ||= []; db.deals.forEach((d) => (d.created_by ||= d.assigned_agent_id)); };
    backfill(); addDocs(); save();
    db.contacts.forEach((c) => { if (!['client', 'marketer', 'survey'].includes(c.contact_type)) c.contact_type = 'survey'; });
    const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

    function check(t, old, next) {
      if (!user()) deny();
      if (t === 'users' && role() !== 'super_admin') deny();
      if (t === 'users' && old.id === me && (next.role !== old.role || next.status !== old.status)) deny('You cannot change your own role or status');
      if (['lead_sources', 'app_settings'].includes(t) && !manager()) deny();
      if (t === 'contacts') {
        if (!old && !manager()) {
          if (role() !== 'agent') deny('Not allowed to add leads');
          if (next.phone?.trim() && db.contacts.some((x) => x.phone?.trim() === next.phone.trim())) deny('A lead with this phone already exists. Ask an Admin.');
        }
        if (old && (role() === 'tc' || !seesContact(old))) deny();
        if (old && !manager() && next.assigned_agent_id !== old.assigned_agent_id) deny('Only admins can assign leads');
        if (old && role() === 'agent' && next.contact_type !== old.contact_type && old.created_by !== me) deny('You can change the type only on leads you added');
        if (old && role() === 'agent' && ['signed_at', 'signed_by', 'created_by', 'private', 'email', 'phone', 'lead_source', 'tags', 'last_contacted_at', 'referred_by'].some((k) => (next[k] ?? null) !== (old[k] ?? null))) deny('Agents can only edit the lead name');
        if (old && role() === 'agent' && old.lead_status === 'signed' && next.lead_status !== 'signed') deny('Only admins can move a signed client back to leads');
      }
      if (t === 'deals') {
        if (old && !manager()) deny('Only admins can move or edit deals');
        if (old ? !seesDeal(old) : !(manager() || (role() === 'agent' && next.assigned_agent_id === me && seesContact(find('contacts', next.contact_id))))) deny();
        if (old && !manager() && (next.contact_id !== old.contact_id || next.assigned_agent_id !== old.assigned_agent_id)) deny('Only admins can change lead routing');
        if (old && role() === 'tc' && ['deal_value', 'commission_rate_pct', 'title'].some((k) => next[k] !== old[k])) deny('Transaction Coordinators cannot edit deal terms');
        if (next.gate_override_reason && next.gate_override_reason !== old?.gate_override_reason && !manager()) deny('Only admins can override the compliance gate');
        if (next.stage === 'closed_won' && old?.stage !== 'closed_won') {
          const req = db.compliance_docs.filter((x) => x.deal_id === old?.id && x.required);
          if (!old && !manager()) deny('Compliance gate: a new deal cannot start as Closed Won');
          if ((!req.length || req.some((x) => x.status !== 'approved')) && !next.gate_override_reason?.trim()) deny('Compliance gate: all required documents must be approved before Closed Won');
        }
      }
      if (t === 'compliance_docs') {
        if (role() === 'agent') deny();
        if (!seesDeal(find('deals', next.deal_id))) deny();
        if (role() === 'agent') {
          if (old?.status === 'approved') deny('Approved documents are locked');
          if (['approved', 'rejected'].includes(next.status) && next.status !== old?.status) deny('Agents cannot approve or reject documents');
        }
      }
      if (['activities', 'tasks', 'assets'].includes(t) && !seesContact(find('contacts', next.contact_id))) deny();
      if (t === 'assets' && role() === 'tc') deny();
      if (t === 'activities' && old) {
        const cairo = (v) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(v));
        if (old.user_id !== me || old.type === 'status_change' || next.type === 'status_change' || cairo(old.created_at) !== today()) deny('You can edit your own comments only on the day you posted them');
      }
      if (t === 'client_statuses' && !manager()) deny();
      if (t === 'seminars' && !manager()) deny();
      if (t === 'seminar_people' && (role() === 'tc' || !seesContact(find('contacts', next.contact_id)))) deny();
      if (t === 'kpi_standards' && role() !== 'super_admin') deny('Only the Super Admin sets KPI standards');
      if (t === 'daily_prints') {
        if (!manager()) deny();
        if (!(next.value >= 0)) deny('Enter a number, 0 or more');
        if (db.daily_prints.some((r) => r.user_id === next.user_id && r.day === next.day && r.id !== old?.id)) deny('That day already has a record');
      }
    }

    return {
      demo: true,
      async userId() { return me && find('users', me) ? me : null; },
      async login(email) { const u = db.users.find((x) => x.email === email && x.status === 'active'); if (!u) deny('Unknown or inactive account'); me = u.id; save(); },
      async logout() { const s = liveSession(); if (s) s.ended_at = s.last_seen_at = now(); me = null; save(); },
      async ping() {
        if (!user()) return;
        const s = liveSession();
        if (s) s.last_seen_at = now(); else db.user_sessions.push({ id: uid(), user_id: me, started_at: now(), last_seen_at: now(), ended_at: null });
        save();
      },
      async sessions(from, to) {
        if (role() !== 'super_admin') return [];
        return db.user_sessions.filter((s) => s.started_at >= from && s.started_at < to).map((s) => ({ ...s })).sort((a, b) => b.started_at.localeCompare(a.started_at));
      },
      async changePassword() { deny('Passwords are not used in demo mode'); },
      async load() {
        if (!user()) return Object.fromEntries(TABLES.map((t) => [t, t === 'users' ? db.users.filter((u) => u.id === me) : []]));
        const out = JSON.parse(JSON.stringify(db));
        out.contacts = out.contacts.filter(seesContact);
        out.deals = out.deals.filter(seesDeal);
        const cs = new Set(out.contacts.map((c) => c.id));
        ['activities', 'tasks', 'assets', 'seminar_people'].forEach((t) => (out[t] = out[t].filter((r) => cs.has(r.contact_id))));
        if (role() === 'tc') out.seminars = out.seminar_people = [];
        if (!manager()) out.daily_prints = out.client_statuses = out.kpi_standards = [];
        out.compliance_docs = out.compliance_docs.filter((x) => seesDeal(find('deals', x.deal_id)));
        return out;
      },
      async insert(t, o) {
        check(t, null, o);
        if (t === 'deals') o = { ...o, created_by: me, stage: !manager() || !o.stage || o.stage === 'new_lead' ? 'contacted' : o.stage };
        if (t === 'contacts') o = { ...o, created_by: me, ...(o.lead_status === 'signed' && role() !== 'agent' ? { signed_at: now(), signed_by: me } : {}) };
        if (t === 'contacts' && role() === 'agent') o = { ...o, assigned_agent_id: me, private: true, last_contacted_at: null, lead_status: 'new' };
        const r = t === 'contacts' ? addContact(o) : t === 'deals' ? addDeal(o) : t === 'activities' ? addActivity({ ...o, user_id: me }) : row(t, o);
        if (t === 'deals' && r.stage === 'closed_won') setStatus(find('contacts', r.contact_id), 'signed');
        else if (t === 'deals' && find('contacts', r.contact_id).lead_status === 'new') setStatus(find('contacts', r.contact_id), 'contacted');
        save(); return r;
      },
      async insertMany(t, rows) { for (const o of rows) await this.insert(t, o); },
      async update(t, id, patch) {
        const old = ['app_settings', 'kpi_standards'].includes(t) ? db[t][0] : find(t, id);
        if (!old) deny();
        const next = { ...old, ...patch };
        check(t, old, next);
        if (t === 'deals') {
          if (next.stage !== 'closed_won') next.gate_override_reason = null;
          next.estimated_gci = Math.round(next.deal_value * next.commission_rate_pct) / 100;
          next.closed_at = next.stage.startsWith('closed') ? (next.stage === old.stage ? old.closed_at : now()) : null;
          if (next.stage !== old.stage) addActivity({ contact_id: old.contact_id, deal_id: id, user_id: me, type: 'status_change', summary: `Stage: ${old.stage} → ${next.stage}`.replace(/_/g, ' ') + (next.gate_override_reason ? ` (admin override: ${next.gate_override_reason})` : '') });
          next.last_activity_at = old.last_activity_at;
        }
        if (t === 'contacts' && next.assigned_agent_id !== old.assigned_agent_id) {
          db.deals.filter((d) => d.contact_id === id && !d.stage.startsWith('closed')).forEach((d) => (d.assigned_agent_id = next.assigned_agent_id));
          db.tasks.filter((k) => k.contact_id === id && !k.done).forEach((k) => (k.assigned_agent_id = next.assigned_agent_id));
        }
        const status = t === 'contacts' && next.lead_status !== old.lead_status ? next.lead_status : null;
        if (status) next.lead_status = old.lead_status;
        Object.assign(old, next, { updated_at: now() });
        if (status) setStatus(old, status);
        if (t === 'deals' && old.stage === 'closed_won' && find('contacts', old.contact_id).lead_status !== 'signed') setStatus(find('contacts', old.contact_id), 'signed');
        save(); return old;
      },
      async remove(t, id) {
        const mayRemove = role() === 'super_admin' || (['lead_sources', 'contacts', 'seminars', 'deals'].includes(t) && manager()) ||
          (t === 'seminar_people' && role() !== 'tc' && seesContact(find('contacts', find(t, id)?.contact_id)));
        if (!mayRemove) deny();
        if (t === 'contacts') {
          const contact = find('contacts', id);
          if (!contact) deny();
          const deals = new Set(db.deals.filter((d) => d.contact_id === id).map((d) => d.id));
          const rows = Object.fromEntries(HISTORY.map((x) => [x, db[x].filter((r) => r.contact_id === id)]));
          rows.compliance_docs = db.compliance_docs.filter((r) => deals.has(r.deal_id));
          rows.client_statuses = db.client_statuses.filter((r) => r.contact_id === id);
          db.bin.unshift({ contact, rows, deleted_at: now(), deleted_by: me });
        }
        const drop = (table, fn) => (db[table] = db[table].filter((r) => !fn(r)));
        drop(t, (r) => r.id === id);
        if (t === 'seminars') drop('seminar_people', (r) => r.seminar_id === id);
        if (t === 'deals') drop('activities', (r) => r.deal_id === id);
        if (t === 'contacts') HISTORY.forEach((x) => drop(x, (r) => r.contact_id === id));
        drop('compliance_docs', (r) => !find('deals', r.deal_id));
        drop('client_statuses', (r) => !find('contacts', r.contact_id));
        save();
      },
      async deleteComment(id) {
        const a = find('activities', id);
        const cairo = (v) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(v));
        if (!a || a.user_id !== me || a.deleted_at || a.type === 'status_change' || cairo(a.created_at) !== cairo(Date.now())) deny('You can delete your own comments only on the day you posted them');
        a.summary = ''; a.deleted_at = now();
        save();
      },
      async setPhoto(photo) { find('users', me).photo = photo; save(); },
      async merge(keepId, dupId) {
        if (!manager()) deny();
        const k = find('contacts', keepId), d = find('contacts', dupId);
        if (!k || !d || k === d) deny();
        if (db.tasks.some((x) => x.contact_id === k.id && x.title === 'Initial Outreach')) db.tasks = db.tasks.filter((x) => !(x.contact_id === d.id && !x.done && x.title === 'Initial Outreach'));
        db.seminar_people.filter((x) => x.contact_id === d.id).forEach((x) => {
          const same = db.seminar_people.find((y) => y.contact_id === k.id && y.seminar_id === x.seminar_id);
          if (same) same.attended ||= x.attended; else x.contact_id = k.id;
        });
        ['deals', 'activities', 'tasks', 'assets'].forEach((t) => db[t].forEach((r) => { if (r.contact_id === d.id) r.contact_id = k.id; }));
        if (!db.client_statuses.some((x) => x.contact_id === k.id)) db.client_statuses.forEach((x) => { if (x.contact_id === d.id) x.contact_id = k.id; });
        db.contacts.forEach((c) => { if (c.referred_by === d.id && c !== k) c.referred_by = k.id; });
        ['last_name', 'phone', 'email', 'lead_source', 'tags', 'assigned_agent_id', 'temperature', 'referred_by'].forEach((f) => { k[f] ||= d[f]; });
        if (k.referred_by === k.id) k.referred_by = null;
        if (d.last_contacted_at > (k.last_contacted_at || '')) k.last_contacted_at = d.last_contacted_at;
        if (d.lead_status === 'signed' || (k.lead_status === 'new' && d.lead_status !== 'new')) { k.signed_at = d.signed_at; k.signed_by = d.signed_by; k.lead_status = d.lead_status; }
        db.tasks.forEach((x) => { if (x.contact_id === k.id && !x.done) x.assigned_agent_id = k.assigned_agent_id; });
        await this.remove('contacts', d.id);
      },
      async bin() {
        if (!manager()) return [];
        emptyOld(); save();
        return db.bin.map((x) => ({ ...x.contact, deleted_at: x.deleted_at, deleted_by: x.deleted_by }));
      },
      async restore(id) {
        if (!manager()) deny();
        emptyOld();
        const x = db.bin.find((y) => y.contact.id === id);
        if (!x) deny();
        db.contacts.push(x.contact);
        Object.entries(x.rows).forEach(([t, rows]) => db[t].push(...rows));
        db.bin = db.bin.filter((y) => y !== x);
        save();
      },
      async purge(id) { if (role() !== 'super_admin') deny('Super Admin only'); db.bin = db.bin.filter((y) => y.contact.id !== id); save(); },
      async submitPrint(value) {
        if (!['super_admin', 'admin', 'agent'].includes(role())) deny();
        if (!(value >= 0)) deny('Enter a number, 0 or more');
        const r = db.daily_prints.find((x) => x.user_id === me && x.day === today());
        r ? (r.value = value) : row('daily_prints', { user_id: me, day: today(), value });
        save();
      },
      async printedToday() { return db.daily_prints.some((x) => x.user_id === me && x.day === today()); },
      async manageUser(b) {
        if (role() !== 'super_admin') deny('Super Admin only');
        if (b.action === 'create') {
          if (db.users.some((u) => u.email === b.email)) deny('Email already used');
          row('users', { name: b.name, email: b.email, role: b.role, license_number: b.license_number, status: 'active' });
        } else if (b.action === 'delete') {
          if (b.id === me) deny('You cannot delete yourself');
          db.users = db.users.filter((u) => u.id !== b.id);
          [...db.contacts, ...db.deals, ...db.tasks].forEach((r) => { if (r.assigned_agent_id === b.id) r.assigned_agent_id = null; });
        }
        save();
      },
      reset() { seed(); backfill(); addDocs(); ensureKpi(); save(); },
      // Demo files stay in this browser; their links are for show only.
      async uploadDoc(file, name, ext) {
        if (!manager()) deny();
        if (file.size > 1048576) deny('Demo mode keeps files up to 1 MB');
        const data = await new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.readAsDataURL(file); });
        row('documents', { name, path: `${crypto.randomUUID()}.${ext}`, size: file.size, created_by: me, data });
        save();
      },
      async removeDoc(doc) { if (!manager()) deny(); db.documents = db.documents.filter((x) => x.id !== doc.id); save(); },
      async docLink(doc) { return `https://example.com/demo-documents/${doc.path}`; },
    };
  }

  window.Store = cfg.supabaseUrl && cfg.supabaseAnonKey ? supabaseStore() : demoStore();
})();
