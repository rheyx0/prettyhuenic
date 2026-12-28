// Pretty Huenic — admin page.
(function () {
  'use strict';

  const C = window.PH_CONFIG;
  const $ = (id) => document.getElementById(id);
  const esc = PH.escape;
  const db = window.supabase.createClient(C.supabaseUrl, C.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });

  const params = new URLSearchParams(location.search);
  let focusId = params.get('booking');
  let focusAction = params.get('action');

  const todayYmd = PH.ymd(new Date());
  const hhmm = (t) => String(t || '').slice(0, 5);

  // ---------- toast ----------
  let toastTimer;
  // Styled replacement for the browser's OK/Cancel box. Resolves true or false.
  function confirmBox(text, { title = 'Are you sure?', yes = 'Yes', danger = false } = {}) {
    return new Promise((resolve) => {
      const modal = $('confirmModal');
      const yesBtn = $('confirmYes');
      const noBtn = $('confirmNo');
      const last = document.activeElement;
      $('confirmTitle').textContent = title;
      $('confirmText').textContent = text;
      yesBtn.textContent = yes;
      yesBtn.className = 'btn ' + (danger ? 'bad' : 'ok');
      modal.hidden = false;
      document.body.classList.add('modal-open');
      yesBtn.focus();
      const done = (answer) => {
        modal.hidden = true;
        document.body.classList.remove('modal-open');
        yesBtn.removeEventListener('click', onYes);
        noBtn.removeEventListener('click', onNo);
        modal.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKey);
        if (last && last.focus) last.focus();
        resolve(answer);
      };
      const onYes = () => done(true);
      const onNo = () => done(false);
      const onBackdrop = (e) => { if (e.target === modal) done(false); };
      const onKey = (e) => {
        if (e.key === 'Escape') done(false);
        if (e.key === 'Tab') { // keep focus inside the box
          e.preventDefault();
          (document.activeElement === yesBtn ? noBtn : yesBtn).focus();
        }
      };
      yesBtn.addEventListener('click', onYes);
      noBtn.addEventListener('click', onNo);
      modal.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKey);
    });
  }

  function toast(msg, bad) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 6000 : 2600);
  }
  const fail = (e) => toast(PH.errorText(e), true);

  // ---------- auth ----------
  async function start() {
    const { data } = await db.auth.getSession();
    if (data.session) await enter();
    else showLogin();
  }

  function showLogin(note) {
    $('appView').hidden = true;
    $('loginView').hidden = false;
    $('loginNote').textContent = note || (focusId ? 'Log in to review this booking.' : '');
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginError').textContent = '';
    $('loginBtn').disabled = true;
    const { error } = await db.auth.signInWithPassword({
      email: $('loginEmail').value.trim(),
      password: $('loginPassword').value,
    });
    $('loginBtn').disabled = false;
    if (error) {
      $('loginError').textContent = /invalid/i.test(error.message) ? 'Wrong email or password.' : PH.errorText(error);
      return;
    }
    $('loginPassword').value = '';
    await enter();
  });

  async function enter() {
    const { data, error } = await db.rpc('is_admin');
    if (error || data !== true) {
      await db.auth.signOut();
      showLogin();
      $('loginError').textContent = error ? PH.errorText(error) : 'This account is not set up as an admin.';
      return;
    }
    $('loginView').hidden = true;
    $('appView').hidden = false;
    showTab('bookings');
    loadBookings();
    if (focusId) loadFocus();
    startLive();
    loadAvatar();
  }

  // ---------- profile picture (just for fun) ----------
  // Saved in the public "avatars" bucket under the admin's own folder; the
  // link is kept on her login (user metadata), so it follows her to any device.
  function showAvatar(url) {
    const img = $('avatarImg');
    img.hidden = !url;
    $('avatarIcon').style.display = url ? 'none' : '';
    $('avatarRemoveBtn').hidden = !url;
    $('avatarBtn').textContent = url ? 'Change profile picture' : 'Add profile picture';
    if (url) img.src = url; else img.removeAttribute('src');
  }
  async function loadAvatar() {
    const { data } = await db.auth.getUser();
    const u = data && data.user;
    showAvatar(u && u.user_metadata ? u.user_metadata.avatar_url || null : null);
  }
  // Crop to a centered square and shrink to 256 px, so phone photos upload fast.
  function squareImage(file, size = 256) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => {
        const side = Math.min(im.naturalWidth, im.naturalHeight);
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(im, (im.naturalWidth - side) / 2, (im.naturalHeight - side) / 2, side, side, 0, 0, size, size);
        URL.revokeObjectURL(url);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read that picture.'))), 'image/jpeg', 0.88);
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file isn\'t a picture we can use. Try a JPG or PNG.')); };
      im.src = url;
    });
  }
  async function clearAvatarFiles(uid, keep) {
    const { data } = await db.storage.from('avatars').list(uid);
    const old = (data || []).map((f) => `${uid}/${f.name}`).filter((p) => p !== keep);
    if (old.length) await db.storage.from('avatars').remove(old);
  }
  $('avatarBtn').addEventListener('click', () => { $('avatarFile').value = ''; $('avatarFile').click(); });
  $('avatarFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) return toast('Please choose a picture.', true);
    try {
      toast('Uploading your picture…');
      const blob = await squareImage(file);
      const { data: ud } = await db.auth.getUser();
      const uid = ud && ud.user && ud.user.id;
      if (!uid) return showLogin('Please log in again.');
      const path = `${uid}/avatar-${Date.now()}.jpg`;
      const up = await db.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
      if (up.error) throw up.error;
      const url = db.storage.from('avatars').getPublicUrl(path).data.publicUrl;
      const { error } = await db.auth.updateUser({ data: { avatar_url: url } });
      if (error) throw error;
      showAvatar(url);
      clearAvatarFiles(uid, path);
      toast('Looking good! ✨');
    } catch (err) { fail(err); }
  });
  $('avatarRemoveBtn').addEventListener('click', async () => {
    if (!(await confirmBox('Your picture will be removed and the plain icon will come back.', { title: 'Remove profile picture?', yes: 'Yes, remove', danger: true }))) return;
    try {
      const { data: ud } = await db.auth.getUser();
      const uid = ud && ud.user && ud.user.id;
      const { error } = await db.auth.updateUser({ data: { avatar_url: null } });
      if (error) throw error;
      showAvatar(null);
      if (uid) clearAvatarFiles(uid, null);
      toast('Profile picture removed.');
    } catch (err) { fail(err); }
  });

  // ---------- live updates ----------
  // The database sends a tiny "bookings changed" signal (no customer details,
  // admins only). We then reload what's on screen, but never while she's in
  // the middle of something (a pop-up, a Reject panel, or typing).
  let liveChannel = null;
  let liveDirty = false;
  let liveNew = 0;
  let liveTimer = null;

  function busy() {
    if (!$('confirmModal').hidden) return true;
    if ([...document.querySelectorAll('.sq-panel')].some((p) => !p.hidden)) return true;
    const a = document.activeElement;
    return !!(a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== 'checkbox');
  }
  function currentTab() {
    const t = document.querySelector('.tab.active');
    return t ? t.dataset.tab : 'bookings';
  }
  function refreshNow() {
    liveDirty = false;
    const tab = currentTab();
    if (tab === 'bookings') { loadBookings(); if (focusId) loadFocus(); } else refreshPendingBadge();
    if (tab === 'schedule') loadSchedule();
    if (liveNew) toast(liveNew === 1 ? 'New booking received.' : `${liveNew} new bookings received.`);
    liveNew = 0;
  }
  function scheduleRefresh() {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(function tryRefresh() {
      if (!liveDirty) return;
      if (document.hidden || busy()) { liveTimer = setTimeout(tryRefresh, 1500); return; }
      refreshNow();
    }, 600);
  }
  function setLive(on) {
    const dot = $('liveDot');
    if (!dot) return;
    dot.classList.toggle('on', on);
    dot.title = on ? 'Live: new bookings appear automatically' : 'Reconnecting…';
  }
  function startLive() {
    if (liveChannel) return;
    liveChannel = db.channel('admin-booking-changes')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'booking_changes' }, (msg) => {
        if (msg.new && msg.new.op === 'INSERT') liveNew++;
        liveDirty = true;
        scheduleRefresh();
      })
      .subscribe((status) => {
        setLive(status === 'SUBSCRIBED');
        // After a dropped connection, catch up on anything missed.
        if (status === 'SUBSCRIBED' && liveChannel.__wasDown) { liveDirty = true; scheduleRefresh(); }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') liveChannel.__wasDown = true;
      });
  }
  function stopLive() {
    if (liveChannel) db.removeChannel(liveChannel);
    liveChannel = null;
    setLive(false);
  }
  // Phones pause background tabs: catch up when she comes back to the page.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && liveChannel) { liveDirty = true; scheduleRefresh(); }
  });

  // ---------- account menu (phone) ----------
  const account = document.querySelector('.account');
  function setMenu(open) {
    account.classList.toggle('open', open);
    $('accountBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  $('accountBtn').addEventListener('click', (e) => { e.stopPropagation(); setMenu(!account.classList.contains('open')); });
  $('accountMenu').addEventListener('click', () => setMenu(false));
  document.addEventListener('click', (e) => { if (!account.contains(e.target)) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

  // ---------- change password ----------
  const pwDialog = $('pwDialog');
  $('pwBtn').addEventListener('click', () => {
    $('pwForm').reset();
    $('pwError').textContent = '';
    pwDialog.showModal();
    $('pwCurrent').focus();
  });
  $('pwCancel').addEventListener('click', () => pwDialog.close());

  $('pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const current = $('pwCurrent').value;
    const next = $('pwNew').value;
    const err = (m) => { $('pwError').textContent = m; };
    err('');
    if (next.length < 8) return err('The new password needs at least 8 characters.');
    if (next !== $('pwConfirm').value) return err('The two new passwords don\'t match.');
    if (next === current) return err('The new password is the same as the current one.');

    $('pwSave').disabled = true;
    try {
      const { data: u } = await db.auth.getUser();
      const email = u && u.user && u.user.email;
      if (!email) { pwDialog.close(); return showLogin('Please log in again.'); }

      // Check the current password before changing it.
      const check = await db.auth.signInWithPassword({ email, password: current });
      if (check.error) return err(/invalid/i.test(check.error.message) ? 'Your current password is wrong.' : PH.errorText(check.error));

      const { error } = await db.auth.updateUser({ password: next });
      if (error) {
        if (/weak|short|characters/i.test(error.message)) return err('That password is too weak. Try a longer one.');
        return err(PH.errorText(error));
      }
      pwDialog.close();
      toast('Password changed. Use the new one next time you log in.');
    } finally {
      $('pwSave').disabled = false;
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    stopLive();
    showAvatar(null);
    await db.auth.signOut();
    showLogin('You are logged out.');
  });

  // ---------- tabs ----------
  function showTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.tab-panel').forEach((p) => { p.hidden = p.id !== 'tab-' + name; });
    if (name === 'schedule') loadSchedule();
    if (name === 'weekly') loadWeekly();
  }
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  document.querySelectorAll('[data-goto]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); showTab(a.dataset.goto); }));

  // =====================================================================
  // BOOKINGS
  // =====================================================================
  let statusFilter = 'pending';

  document.querySelectorAll('#statusFilter .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      statusFilter = chip.dataset.status;
      document.querySelectorAll('#statusFilter .chip').forEach((c) => c.classList.toggle('active', c === chip));
      loadBookings();
    });
  });
  $('upcomingOnly').addEventListener('change', loadBookings);

  function whenText(b) {
    const d = PH.parseYmd(String(b.booking_date).slice(0, 10));
    return `${PH.DOW[d.getDay()]}, ${PH.MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}, ${d.getFullYear()} · ${b.booking_time || ''}`;
  }

  function bookingCard(b, focus) {
    const el = document.createElement('article');
    const squeeze = b.request_type === 'squeeze';
    el.className = `booking ${b.status}` + (squeeze ? ' squeeze' : '') + (focus ? ' focus' : '');
    const ig = (b.instagram || '').replace(/^@/, '');
    const rows = [
      ['Service', b.service],
      b.additional ? ['Add-on', b.additional] : null,
      ['Design', b.design || 'None'],
      ['Total', b.total_price != null ? PH.peso(b.total_price) : '—'],
      ['Down payment', b.down_payment != null ? `${PH.peso(b.down_payment)} via ${b.payment_method || '—'}` : (b.payment_method || '—')],
      ['Instagram', ig ? `<a href="https://instagram.com/${encodeURIComponent(ig)}" target="_blank" rel="noopener">@${esc(ig)}</a>` : '—', true],
      b.email ? ['Email', `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>`, true] : null,
      b.rescheduled_from ? [squeeze ? 'Asked for' : 'First booked', b.rescheduled_from] : null,
      b.refund_status ? ['Refund', b.refund_status === 'refunded' ? `${PH.peso(b.down_payment || 0)} refunded` : `${PH.peso(b.down_payment || 0)} to refund`] : null,
    ].filter(Boolean);

    el.innerHTML = `
      <div>
        ${squeeze ? `<p class="sq-tag">Squeeze-in request${b.rescheduled_from ? ' · rescheduled' : ''}</p>` : (b.rescheduled_from ? '<p class="sq-tag re-tag">Rescheduled</p>' : '')}
        <p class="b-when">${esc(whenText(b))}<span class="status ${esc(b.status)}">${esc(b.status)}</span></p>
        <p class="b-name">${esc(b.first_name)} ${esc(b.last_name)}</p>
        <dl class="b-meta">${rows.map(([k, v, html]) => `<dt>${k}</dt><dd>${html ? v : esc(v)}</dd>`).join('')}</dl>
      </div>
      <div class="b-side">
        ${b.receipt_url ? `<a href="${esc(b.receipt_url)}" target="_blank" rel="noopener" title="Open receipt"><img class="b-receipt" src="${esc(b.receipt_url)}" alt="Receipt from ${esc(b.first_name)}" loading="lazy"></a>` : '<span class="muted small">No receipt</span>'}
        <div class="b-actions"></div>
      </div>`;

    const actions = el.querySelector('.b-actions');
    const add = (label, cls, status, ask) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn sm ${cls}`;
      btn.textContent = label;
      btn.addEventListener('click', () => setStatus(b, status, ask));
      actions.appendChild(btn);
    };
    if (b.status === 'pending' || b.status === 'confirmed') {
      decisionActions(b, el, actions);
    } else if (b.refund_status === 'owed') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn sm ok';
      btn.textContent = 'Mark as refunded';
      btn.addEventListener('click', () => saveBooking(b, { refund_status: 'refunded' }, 'Marked as refunded.'));
      actions.appendChild(btn);
    } else if (b.refund_status !== 'refunded') {
      add('Move back to pending', 'ghost', 'pending');
    }
    return el;
  }

  // ---------- Approve, or Reject/Cancel → Reschedule / Refund / No refund ----------
  // Pending: Approve (Accept for squeeze-ins) or Reject (Decline).
  // Confirmed: Cancel or reschedule.
  function decisionActions(b, el, actions) {
    const squeeze = b.request_type === 'squeeze';
    const pending = b.status === 'pending';
    const dp = PH.peso(b.down_payment || 0);
    const btn = (label, cls, onClick) => {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = `btn sm ${cls}`;
      x.textContent = label;
      x.addEventListener('click', onClick);
      return x;
    };
    const panel = document.createElement('div');
    panel.className = 'sq-panel';
    panel.hidden = true;
    el.appendChild(panel);

    const showMain = () => {
      panel.hidden = true;
      if (pending) {
        actions.replaceChildren(
          squeeze
            ? btn('Accept', 'ok', () => setStatus(b, 'confirmed', `Accept ${b.first_name}'s squeeze-in for ${whenText(b)}?`))
            : btn('Approve', 'ok', () => setStatus(b, 'confirmed')),
          btn(squeeze ? 'Decline' : 'Reject', 'bad', showChoices),
        );
      } else {
        actions.replaceChildren(btn('Cancel or reschedule', 'ghost', showChoices));
      }
    };
    const showChoices = () => {
      panel.hidden = false;
      const q = pending ? "Can't take this booking? Choose what to do:" : 'What happened to this booking?';
      panel.innerHTML = `
        <p class="sq-q">${q}</p>
        <div class="sq-choices"></div>
        <p class="sq-help">
          <b>Reschedule</b>: move it to another date and time (the ${dp} carries over).<br>
          <b>Refund</b>: you'll send the ${dp} back (e.g. you can't do it, or an emergency).<br>
          <b>No refund</b>: the ${dp} is kept, e.g. the payment never arrived, or the customer cancelled (your policy says it's non-refundable).
        </p>`;
      panel.querySelector('.sq-choices').append(
        btn('Reschedule', 'ok', showReschedule),
        btn(`Refund ${dp}`, 'bad', () => closeBooking(b, true)),
        btn('No refund', 'bad', () => closeBooking(b, false)),
        btn('Back', 'ghost', showMain),
      );
      actions.replaceChildren();
    };
    const showReschedule = () => {
      panel.innerHTML = `
        <p class="sq-q">Agree on the new time with ${esc(b.first_name)} first, then save it here.</p>
        <div class="sq-fields">
          <label>New date <input type="date" class="sq-date" min="${todayYmd}" value="${esc(String(b.booking_date).slice(0, 10))}"></label>
          <label>New time <input type="time" class="sq-time" step="900" value="${esc(hhmm(b.slot_start || ''))}"></label>
        </div>
        <div class="sq-choices"></div>`;
      panel.querySelector('.sq-choices').append(
        btn('Save new time', 'ok', () => rescheduleBooking(b, panel.querySelector('.sq-date').value, panel.querySelector('.sq-time').value)),
        btn('Back', 'ghost', showChoices),
      );
    };
    showMain();
  }

  async function saveBooking(b, patch, msg) {
    const { error } = await db.from('bookings').update(patch).eq('id', b.id);
    if (error) return fail(error);
    toast(msg);
    if (focusId === b.id) loadFocus();
    loadBookings();
  }

  // Reject/decline a pending booking, or cancel a confirmed one. The time opens up again.
  async function closeBooking(b, refund) {
    const dp = PH.peso(b.down_payment || 0);
    const verb = b.status === 'pending' ? (b.request_type === 'squeeze' ? 'Decline' : 'Reject') : 'Cancel';
    const ask = refund
      ? `${verb} ${b.first_name}'s booking and refund ${dp}? The time slot will open up again.`
      : `${verb} ${b.first_name}'s booking without a refund? The ${dp} is kept and the time slot will open up again.`;
    if (!(await confirmBox(ask, { title: refund ? 'Refund this booking?' : 'Close without a refund?', yes: refund ? `Yes, refund ${dp}` : 'Yes, no refund', danger: true }))) return;
    const patch = refund
      ? { status: 'rejected', refund_status: 'owed', decline_reason: `${verb}ed, down payment to be refunded` }
      : { status: 'rejected', refund_status: null, decline_reason: `${verb}ed, no refund` };
    saveBooking(b, patch, refund
      ? `Done. Remember to send ${b.first_name} the ${dp} refund, then tap "Mark as refunded".`
      : 'Done. The time slot is open again.');
  }

  async function rescheduleBooking(b, date, time) {
    if (!date || !time) return toast('Pick the new date and time.', true);
    if (new Date(`${date}T${time}`) <= new Date()) return toast('The new time must be in the future.', true);
    const { data: clash, error: e1 } = await db.from('bookings')
      .select('id, first_name, last_name')
      .eq('booking_date', date).eq('slot_start', `${time}:00`)
      .in('status', ['pending', 'confirmed']).neq('id', b.id);
    if (e1) return fail(e1);
    if (clash && clash.length) return toast(`${clash[0].first_name} ${clash[0].last_name} already has that time.`, true);
    const was = whenText(b);
    const label = PH.time12(time);
    if (!(await confirmBox(`Move ${b.first_name}'s booking to ${whenText({ booking_date: date, booking_time: label })} and confirm it?`, { title: 'Reschedule booking?', yes: 'Yes, reschedule' }))) return;
    saveBooking(b, {
      booking_date: date, slot_start: time, booking_time: label,
      rescheduled_from: b.rescheduled_from || was, status: 'confirmed',
    }, `Rescheduled and confirmed. Message ${b.first_name} about the new time.`);
  }

  async function setStatus(b, status, ask) {
    if (ask && !(await confirmBox(ask, { title: status === 'confirmed' ? 'Accept this squeeze-in?' : 'Are you sure?', yes: status === 'confirmed' ? 'Yes, accept' : 'Yes' }))) return;
    if (status === 'confirmed' && b.slot_start) {
      const { data: clash } = await db.from('bookings')
        .select('id, first_name, last_name')
        .eq('booking_date', String(b.booking_date).slice(0, 10))
        .eq('slot_start', b.slot_start)
        .eq('status', 'confirmed')
        .neq('id', b.id);
      if (clash && clash.length && !(await confirmBox(`${clash[0].first_name} ${clash[0].last_name} is already confirmed for this time. Approve anyway?`, { title: 'Time already taken', yes: 'Approve anyway', danger: true }))) return;
    }
    const { error } = await db.from('bookings').update({ status }).eq('id', b.id);
    if (error) return fail(error);
    toast(status === 'confirmed' ? (b.request_type === 'squeeze' ? 'Squeeze-in accepted. Message the customer to confirm.' : 'Booking approved.') : status === 'rejected' ? 'Booking rejected. The slot is open again.' : 'Moved back to pending.');
    if (focusId === b.id) loadFocus();
    loadBookings();
  }

  async function loadBookings() {
    $('bookingsStatus').textContent = 'Loading…';
    let q = db.from('bookings').select('*');
    if (statusFilter !== 'all') q = q.eq('status', statusFilter);
    const upcoming = $('upcomingOnly').checked;
    if (upcoming) q = q.gte('booking_date', todayYmd);
    q = q.order('booking_date', { ascending: upcoming }).order('slot_start', { ascending: true }).limit(200);
    const { data, error } = await q;

    const list = $('bookingList');
    list.innerHTML = '';
    if (error) { $('bookingsStatus').textContent = ''; return fail(error); }
    $('bookingsStatus').textContent = data.length ? '' : 'No bookings here.';
    data.forEach((b) => list.appendChild(bookingCard(b, b.id === focusId)));
    refreshPendingBadge();
  }

  async function refreshPendingBadge() {
    const { count } = await db.from('bookings').select('id', { count: 'exact', head: true })
      .eq('status', 'pending').gte('booking_date', todayYmd);
    const badge = $('pendingBadge');
    badge.hidden = !count;
    badge.textContent = count || '';
  }

  // A booking opened from the email's Approve/Reject link.
  async function loadFocus() {
    const box = $('focusBooking');
    const { data, error } = await db.from('bookings').select('*').eq('id', focusId).maybeSingle();
    box.innerHTML = '';
    if (error || !data) {
      box.innerHTML = '<p class="focus-banner">That booking link didn\'t match any booking.</p>';
      return;
    }
    const banner = document.createElement('p');
    banner.className = 'focus-banner';
    if (data.status === 'pending' && focusAction === 'approve') banner.textContent = 'You opened the Approve link. Check the receipt, then tap Approve.';
    else if (data.status === 'pending' && focusAction === 'reject') banner.textContent = 'You opened the Reject link. Tap Reject to confirm.';
    else banner.textContent = `This booking is ${data.status}.`;
    box.appendChild(banner);
    box.appendChild(bookingCard(data, true));
  }

  // =====================================================================
  // SCHEDULE
  // =====================================================================
  let weekly = [];        // weekly_slots rows
  let customDays = new Set();
  let daySlots = {};      // ymd -> rows
  let dayBookings = {};   // ymd -> active bookings
  let schedMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let selectedDay = null;

  function effectiveSlots(ymd) {
    if (customDays.has(ymd)) return (daySlots[ymd] || []).slice().sort((a, b) => a.start_time.localeCompare(b.start_time));
    const dow = PH.parseYmd(ymd).getDay();
    return weekly.filter((w) => w.weekday === dow).sort((a, b) => a.start_time.localeCompare(b.start_time));
  }
  function bookingAt(ymd, start) {
    return (dayBookings[ymd] || []).find((b) => hhmm(b.slot_start) === hhmm(start)) || null;
  }

  async function loadWeeklyRows() {
    const { data, error } = await db.from('weekly_slots').select('*').order('weekday').order('start_time');
    if (error) throw error;
    weekly = data;
  }

  async function loadSchedule() {
    try {
      const y = schedMonth.getFullYear();
      const m = schedMonth.getMonth();
      const from = PH.ymd(new Date(y, m, 1));
      const to = PH.ymd(new Date(y, m + 1, 0));
      const [cd, ds, bk] = await Promise.all([
        db.from('custom_days').select('day').gte('day', from).lte('day', to),
        db.from('day_slots').select('*').gte('slot_date', from).lte('slot_date', to),
        db.from('bookings').select('id, first_name, last_name, booking_date, booking_time, slot_start, status, request_type')
          .gte('booking_date', from).lte('booking_date', to).in('status', ['pending', 'confirmed']),
        loadWeeklyRows(),
      ]);
      for (const r of [cd, ds, bk]) if (r.error) throw r.error;
      customDays = new Set(cd.data.map((r) => r.day));
      daySlots = {};
      ds.data.forEach((r) => { (daySlots[r.slot_date] = daySlots[r.slot_date] || []).push(r); });
      dayBookings = {};
      bk.data.forEach((r) => { const k = String(r.booking_date).slice(0, 10); (dayBookings[k] = dayBookings[k] || []).push(r); });
      drawSchedule();
      drawDay();
    } catch (e) { fail(e); }
  }

  function drawSchedule() {
    const y = schedMonth.getFullYear();
    const m = schedMonth.getMonth();
    $('schedMonth').textContent = `${PH.MONTHS[m]} ${y}`;
    const grid = $('schedGrid');
    grid.innerHTML = '';
    PH.DOW.forEach((d) => { const e = document.createElement('div'); e.className = 'cal-dow'; e.textContent = d; grid.appendChild(e); });
    for (let i = 0; i < new Date(y, m, 1).getDay(); i++) grid.appendChild(document.createElement('div'));
    const days = new Date(y, m + 1, 0).getDate();
    for (let day = 1; day <= days; day++) {
      const ymd = PH.ymd(new Date(y, m, day));
      const slots = effectiveSlots(ymd);
      const booked = slots.filter((s) => bookingAt(ymd, s.start_time)).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      const closed = slots.length === 0;
      const cls = ['cal-day'];
      if (ymd < todayYmd) cls.push('past');
      if (closed) cls.push('closed');
      else if (booked === slots.length) cls.push('full');
      if (customDays.has(ymd)) cls.push('custom');
      if (ymd === selectedDay) cls.push('selected');
      if (ymd === todayYmd) cls.push('today');
      btn.className = cls.join(' ');
      btn.innerHTML = `<span class="num">${day}</span><small>${closed ? 'Closed' : `${slots.length - booked}/${slots.length} open`}</small>`;
      btn.addEventListener('click', () => { selectedDay = ymd; drawSchedule(); drawDay(); });
      grid.appendChild(btn);
    }
  }

  $('schedPrev').addEventListener('click', () => { schedMonth = new Date(schedMonth.getFullYear(), schedMonth.getMonth() - 1, 1); selectedDay = null; loadSchedule(); });
  $('schedNext').addEventListener('click', () => { schedMonth = new Date(schedMonth.getFullYear(), schedMonth.getMonth() + 1, 1); selectedDay = null; loadSchedule(); });

  // Jump from the Schedule tab to one booking's card in the Bookings tab.
  function openBooking(id) {
    focusId = id;
    focusAction = null;
    showTab('bookings');
    loadFocus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function drawDay() {
    const panel = $('dayPanel');
    if (!selectedDay) { panel.innerHTML = '<p class="muted">Pick a date on the calendar.</p>'; return; }
    const ymd = selectedDay;
    const d = PH.parseYmd(ymd);
    const past = ymd < todayYmd;
    const custom = customDays.has(ymd);
    const slots = effectiveSlots(ymd);
    const mode = slots.length === 0 ? 'Closed' : custom ? 'Custom hours for this date' : `Using your weekly hours for ${PH.DOW_FULL[d.getDay()]}`;

    panel.innerHTML = `
      <h2>${PH.DOW_FULL[d.getDay()]}, ${PH.MONTHS[d.getMonth()]} ${d.getDate()}</h2>
      <p class="day-mode muted">${mode}${past ? ' · this date has passed' : ''}</p>
      <div id="dayRows"></div>
      ${past ? '' : `
      <form class="inline-form" id="addSlotForm">
        <input type="time" id="addStart" required aria-label="Start time">
        <span>to</span>
        <input type="time" id="addEnd" required aria-label="End time">
        <label class="check-label small"><input type="checkbox" id="addSqueeze"> Squeeze-in</label>
        <button class="btn sm" type="submit">Add time slot</button>
      </form>
      <div class="day-actions">
        ${slots.length ? '<button type="button" class="btn sm ghost" id="closeDayBtn">Close this day</button>' : ''}
        ${custom ? '<button type="button" class="btn sm ghost" id="resetDayBtn">Go back to weekly hours</button>' : ''}
      </div>`}`;

    const rows = panel.querySelector('#dayRows');
    // Bookings that don't line up with a slot: squeeze-in requests at their own
    // time, rescheduled bookings, or bookings made before the hours changed.
    const stray = (dayBookings[ymd] || []).filter((b) => !slots.some((s) => hhmm(s.start_time) === hhmm(b.slot_start)));
    if (!slots.length && !stray.length) rows.innerHTML = '<p class="muted">No time slots. Customers can\'t book this date.</p>';
    const items = [
      ...slots.map((s) => ({ at: hhmm(s.start_time), slot: s })),
      ...stray.map((b) => ({ at: hhmm(b.slot_start) || '99:99', booking: b })),
    ].sort((a, b) => a.at.localeCompare(b.at));

    items.forEach(({ slot: s, booking: sb }) => {
      const row = document.createElement('div');
      if (sb) {
        // A customer's own booking time: shown like a slot, but managed in Bookings.
        const squeeze = sb.request_type === 'squeeze';
        const who = `${esc(sb.first_name)} ${esc(sb.last_name)}`;
        row.className = 'slot-row booking-row' + (squeeze ? ' squeeze' : '');
        row.innerHTML = `
          <span class="t">${esc(sb.slot_start ? PH.time12(hhmm(sb.slot_start)) : sb.booking_time)}</span>
          <span class="booked${sb.status === 'pending' ? ' waiting' : ''}">${sb.status === 'pending' ? 'Requested' : 'Booked'}: ${who} (${esc(sb.status)})</span>
          <label title="${squeeze ? 'A customer\'s squeeze-in. Change it from the Bookings tab.' : 'A customer\'s booking. Change it from the Bookings tab.'}"><input type="checkbox" ${squeeze ? 'checked' : ''} disabled> Squeeze-in</label>
          <button type="button" class="link-btn">View booking</button>`;
        row.querySelector('.link-btn').addEventListener('click', () => openBooking(sb.id));
        rows.appendChild(row);
        return;
      }
      const b = bookingAt(ymd, s.start_time);
      row.className = 'slot-row';
      row.innerHTML = `
        <span class="t">${PH.slotLabel(s.start_time, s.end_time)}</span>
        ${b ? `<span class="booked${b.status === 'pending' ? ' waiting' : ''}">Booked: ${esc(b.first_name)} ${esc(b.last_name)} (${esc(b.status)})</span>` : '<span class="free">Free</span>'}
        <label><input type="checkbox" ${s.is_squeeze ? 'checked' : ''} ${past ? 'disabled' : ''}> Squeeze-in</label>
        ${past ? '' : `<button type="button" class="link-btn" ${b ? 'disabled title="Cancel the booking first"' : ''}>Remove</button>`}`;
      row.querySelector('input').addEventListener('change', (e) => setSqueeze(ymd, s.start_time, e.target.checked));
      const rm = row.querySelector('.link-btn');
      if (rm) rm.addEventListener('click', () => removeSlot(ymd, s.start_time));
      rows.appendChild(row);
    });

    if (past) return;
    panel.querySelector('#addSlotForm').addEventListener('submit', (e) => {
      e.preventDefault();
      addSlot(ymd, $('addStart').value, $('addEnd').value, $('addSqueeze').checked);
    });
    const closeBtn = panel.querySelector('#closeDayBtn');
    if (closeBtn) closeBtn.addEventListener('click', () => closeDay(ymd));
    const resetBtn = panel.querySelector('#resetDayBtn');
    if (resetBtn) resetBtn.addEventListener('click', () => resetDay(ymd));
  }

  // Copy the weekly hours onto this date so it can be edited on its own.
  async function ensureCustom(ymd, copyWeekly = true) {
    if (customDays.has(ymd)) return;
    const { error } = await db.from('custom_days').insert({ day: ymd });
    if (error && error.code !== '23505') throw error;
    if (copyWeekly) {
      const dow = PH.parseYmd(ymd).getDay();
      const rows = weekly.filter((w) => w.weekday === dow).map((w) => ({
        slot_date: ymd, start_time: w.start_time, end_time: w.end_time, is_squeeze: w.is_squeeze,
      }));
      if (rows.length) {
        const r = await db.from('day_slots').insert(rows);
        if (r.error) throw r.error;
      }
    }
    customDays.add(ymd);
  }

  function overlaps(list, start, end, ignoreStart) {
    return list.some((s) => hhmm(s.start_time) !== hhmm(ignoreStart) && start < hhmm(s.end_time) && end > hhmm(s.start_time));
  }

  async function addSlot(ymd, start, end, squeeze) {
    if (!start || !end) return toast('Enter a start and end time.', true);
    if (end <= start) return toast('The end time must be after the start time.', true);
    if (overlaps(effectiveSlots(ymd), start, end)) return toast('That time overlaps another slot on this day.', true);
    try {
      await ensureCustom(ymd);
      const { error } = await db.from('day_slots').insert({ slot_date: ymd, start_time: start, end_time: end, is_squeeze: squeeze });
      if (error) throw error;
      toast('Time slot added.');
      loadSchedule();
    } catch (e) { fail(e); }
  }

  async function removeSlot(ymd, start) {
    if (bookingAt(ymd, start)) return toast('This slot has a booking. Cancel the booking first.', true);
    try {
      await ensureCustom(ymd);
      const { error } = await db.from('day_slots').delete().eq('slot_date', ymd).eq('start_time', start);
      if (error) throw error;
      toast('Time slot removed.');
      loadSchedule();
    } catch (e) { fail(e); }
  }

  async function setSqueeze(ymd, start, value) {
    try {
      await ensureCustom(ymd);
      const { error } = await db.from('day_slots').update({ is_squeeze: value }).eq('slot_date', ymd).eq('start_time', start);
      if (error) throw error;
      toast(value ? 'Marked as squeeze-in (₱500 down payment).' : 'Back to a regular slot.');
      loadSchedule();
    } catch (e) { fail(e); }
  }

  async function closeDay(ymd) {
    const booked = (dayBookings[ymd] || []).length;
    const msg = booked
      ? `This day has ${booked} booking(s). Closing it stops new bookings, but the existing bookings stay. Close it?`
      : 'Close this day? Customers won\'t be able to book it.';
    if (!(await confirmBox(msg, { title: 'Close this day?', yes: 'Yes, close it', danger: true }))) return;
    try {
      await ensureCustom(ymd, false);
      const { error } = await db.from('day_slots').delete().eq('slot_date', ymd);
      if (error) throw error;
      toast('Day closed.');
      loadSchedule();
    } catch (e) { fail(e); }
  }

  async function resetDay(ymd) {
    if (!(await confirmBox('Your changes to this date will be removed and it will use your normal weekly hours again.', { title: 'Reset this day?', yes: 'Yes, reset' }))) return;
    const { error } = await db.from('custom_days').delete().eq('day', ymd);
    if (error) return fail(error);
    customDays.delete(ymd);
    toast('This date follows your weekly hours again.');
    loadSchedule();
  }

  // =====================================================================
  // WEEKLY HOURS
  // =====================================================================
  async function loadWeekly() {
    try { await loadWeeklyRows(); drawWeekly(); } catch (e) { fail(e); }
  }

  function drawWeekly() {
    const list = $('weeklyList');
    list.innerHTML = '';
    [1, 2, 3, 4, 5, 6, 0].forEach((dow) => {
      const slots = weekly.filter((w) => w.weekday === dow);
      const card = document.createElement('div');
      card.className = 'weekday';
      card.innerHTML = `<h3>${PH.DOW_FULL[dow]}</h3>${slots.length ? '' : '<p class="empty">Closed</p>'}<div class="rows"></div>
        <form class="inline-form">
          <input type="time" required aria-label="Start time">
          <span>to</span>
          <input type="time" required aria-label="End time">
          <label class="check-label small"><input type="checkbox"> Squeeze-in</label>
          <button class="btn sm" type="submit">Add</button>
        </form>`;
      const rows = card.querySelector('.rows');
      slots.forEach((s) => {
        const row = document.createElement('div');
        row.className = 'slot-row';
        row.innerHTML = `<span class="t">${PH.slotLabel(s.start_time, s.end_time)}</span>
          <label><input type="checkbox" ${s.is_squeeze ? 'checked' : ''}> Squeeze-in</label>
          <button type="button" class="link-btn">Remove</button>`;
        row.querySelector('input').addEventListener('change', async (e) => {
          const { error } = await db.from('weekly_slots').update({ is_squeeze: e.target.checked }).eq('id', s.id);
          if (error) return fail(error);
          toast('Saved.');
          loadWeekly();
        });
        row.querySelector('.link-btn').addEventListener('click', async () => {
          if (!(await confirmBox(`Remove ${PH.slotLabel(s.start_time, s.end_time)} from every ${PH.DOW_FULL[dow]}? Existing bookings stay.`, { title: 'Remove weekly slot?', yes: 'Yes, remove', danger: true }))) return;
          const { error } = await db.from('weekly_slots').delete().eq('id', s.id);
          if (error) return fail(error);
          toast('Removed.');
          loadWeekly();
        });
        rows.appendChild(row);
      });
      const form = card.querySelector('form');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const [startEl, endEl] = form.querySelectorAll('input[type=time]');
        const sq = form.querySelector('input[type=checkbox]').checked;
        const start = startEl.value;
        const end = endEl.value;
        if (end <= start) return toast('The end time must be after the start time.', true);
        if (overlaps(slots, start, end)) return toast('That time overlaps another slot on this day.', true);
        const { error } = await db.from('weekly_slots').insert({ weekday: dow, start_time: start, end_time: end, is_squeeze: sq });
        if (error) return fail(error);
        toast(`Added to every ${PH.DOW_FULL[dow]}.`);
        loadWeekly();
      });
      list.appendChild(card);
    });
  }

  db.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') showLogin();
  });

  start();
})();
