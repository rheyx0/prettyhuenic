// Pretty Huenic — customer booking flow.
// Steps: home → policies → services (with add-ons) → design → details → confirm → done
(function () {
  'use strict';

  const C = window.PH_CONFIG;
  const $ = (id) => document.getElementById(id);
  // Always book as a regular visitor, even if the admin is logged in in this browser
  // (receipt uploads are only allowed for visitors who aren't logged in).
  const db = window.supabase.createClient(C.supabaseUrl, C.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'ph-booking-guest' },
  });
  try { window.emailjs && emailjs.init({ publicKey: C.emailjs.publicKey }); } catch (e) { /* email is optional */ }

  const STEPS = ['home', 'policies', 'services', 'design', 'details', 'confirm', 'done'];

  // ---------- state (kept for this browser tab so a refresh doesn't lose it) ----------
  const STORE_KEY = 'ph-booking-v4';
  const fresh = () => ({
    service: null,        // service id
    servicesDecided: false, // pressed NEXT or "Book this service"
    addons: [],           // add-on ids (picked on the Services page)
    design: null,         // tier id
    designDecided: false, // pressed SKIP or NEXT
    agreed: false,
    firstName: '', lastName: '', instagram: '', email: '',
    date: null,           // 'YYYY-MM-DD'
    slot: null,           // { start, end, squeeze }
    request: null,        // squeeze-in request instead of a slot: { date, start }
    payment: C.paymentMethods[0].id,
    done: null,           // { firstName, dateText, timeText } after submit
  });
  let state = fresh();
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    if (saved && typeof saved === 'object') state = Object.assign(fresh(), saved);
  } catch (e) { /* storage unavailable */ }
  // Preview mode (?preview in the URL): sample details so every step can be
  // viewed directly. Nothing is saved and bookings can't be submitted.
  const PREVIEW = new URLSearchParams(location.search).has('preview');
  const sampleDone = () => ({ firstName: 'Sample', when: whenText(picked()), request: !!state.request });
  if (PREVIEW) {
    state = Object.assign(fresh(), {
      service: C.services[0].id, servicesDecided: true, design: C.designTiers[0].id, designDecided: true, agreed: true,
      firstName: 'Sample', lastName: 'Customer', instagram: '@sample', email: 'sample@example.com',
      date: PH.ymd(new Date(Date.now() + 7 * 864e5)), slot: { start: '13:00', end: '15:00', squeeze: false },
    });
  }
  const save = () => { if (PREVIEW) return; try { sessionStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ } };

  let receiptFile = null;

  // ---------- helpers ----------
  const findService = (id) => C.services.find((s) => s.id === id) || null;
  const findTier = (id) => C.designTiers.find((t) => t.id === id) || null;
  const findPay = (id) => C.paymentMethods.find((m) => m.id === id) || C.paymentMethods[0];

  const chosenAddons = () => C.addons.filter((a) => state.addons.includes(a.id));
  const range = (min, max) => (min === max ? PH.peso(min) : `${PH.peso(min)}–${PH.peso(max)}`);
  const tierRange = (t) => range(t.price, t.priceMax || t.price);
  const svcRange = (s) => range(s.price, s.priceMax || s.price);

  function serviceText() {
    const parts = [findService(state.service)?.label, ...chosenAddons().map((a) => a.label)].filter(Boolean);
    return parts.join(' & ');
  }
  function totals() {
    const s = findService(state.service);
    const t = findTier(state.design);
    let min = (s?.price || 0) + (t?.price || 0);
    let max = (s ? (s.priceMax || s.price) : 0) + (t ? (t.priceMax || t.price) : 0);
    chosenAddons().forEach((a) => { min += a.priceMin; max += a.priceMax; });
    return { min, max };
  }
  function totalText() {
    const t = totals();
    return t.min === t.max ? PH.peso(t.min) : `${PH.peso(t.min)} – ${PH.peso(t.max)}`;
  }
  function dateText(ymd) {
    const d = PH.parseYmd(ymd);
    return `${PH.DOW_FULL[d.getDay()]}, ${PH.MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}`;
  }
  // The time the customer chose: an open slot, or a squeeze-in request.
  function picked() {
    if (state.request) {
      return state.request.date && state.request.start
        ? { date: state.request.date, start: state.request.start, squeeze: true, request: true } : null;
    }
    if (state.date && state.slot) return { date: state.date, start: state.slot.start, end: state.slot.end, squeeze: state.slot.squeeze, request: false };
    return null;
  }
  const whenText = (p) => (p ? `${dateText(p.date)}, ${PH.time12(p.start)}` : '');
  const downPayment = () => { const p = picked(); return p && p.squeeze ? C.downPayment.squeeze : C.downPayment.regular; };
  const REQUEST_DAYS = 92;

  // Why a squeeze-in request can't be sent yet ('' if it can, 'incomplete' if unfinished).
  function requestProblem() {
    const r = state.request;
    if (!r || !r.date || !r.start) return 'incomplete';
    const at = new Date(`${r.date}T${r.start}`);
    if (Number.isNaN(at.getTime())) return 'Please check the date and time.';
    if (at <= new Date()) return 'Please choose a date and time in the future.';
    if (r.date > PH.ymd(new Date(Date.now() + REQUEST_DAYS * 864e5))) return 'Please choose a date within the next 3 months.';
    const month = monthCache[r.date.slice(0, 7)];
    if (month && !month.error && !(month.slots[r.date] || []).length) return 'Sorry, we\'re closed that day. Please pick another date.';
    const open = month && (month.slots[r.date] || []).find((s) => !s.taken && r.start >= s.start && r.start < s.end);
    if (open) return `The ${PH.time12(open.start)} slot is open that day. Go back to the open times and pick it there.`;
    return '';
  }

  function detailsValid() {
    const emailOk = !state.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.email);
    const whenOk = state.request ? requestProblem() === '' : !!(state.date && state.slot);
    return state.firstName.trim() && state.lastName.trim() && state.instagram.trim() && emailOk && whenOk;
  }

  // Which step is the furthest the customer may open right now?
  function furthestAllowed() {
    if (state.done) return 'done';
    if (!state.agreed) return 'policies';
    if (!state.servicesDecided || !(state.service || state.addons.length)) return 'services';
    if (!state.designDecided) return 'design';
    if (!detailsValid()) return 'details';
    return 'confirm';
  }

  // ---------- router ----------
  function currentStep() {
    const h = location.hash.replace('#', '');
    return STEPS.includes(h) ? h : 'home';
  }
  function go(step) {
    if (location.hash === '#' + step) render();
    else location.hash = step;
  }
  function render() {
    let step = currentStep();
    // A finished booking: leaving the thank-you page starts over.
    if (PREVIEW) state.done = step === 'done' ? sampleDone() : null;
    if (state.done && step !== 'done') { state = fresh(); save(); }
    if (step === 'done' && !state.done) step = 'home';
    const limit = furthestAllowed();
    if (step !== 'home' && STEPS.indexOf(step) > STEPS.indexOf(limit)) {
      step = limit;
      history.replaceState(null, '', '#' + step);
    }
    document.querySelectorAll('.step').forEach((el) => { el.hidden = el.dataset.step !== step; });
    window.scrollTo(0, 0);
    const fns = { services: renderServices, design: renderDesign, policies: renderPolicies, details: renderDetails, confirm: renderConfirm, done: renderDone };
    if (fns[step]) fns[step]();
  }
  window.addEventListener('hashchange', render);

  // ---------- services (+ add-ons on the same page) ----------
  function pickService(id) {
    state.service = state.service === id ? null : id;
    state.servicesDecided = false;
    save();
    renderServices();
  }
  function toggleAddon(id) {
    state.addons = state.addons.includes(id) ? state.addons.filter((x) => x !== id) : [...state.addons, id];
    state.servicesDecided = false;
    save();
    renderServices();
  }
  function bookNow(id) {
    state.service = id;
    state.servicesDecided = true;
    save();
    go('design');
  }
  // Tapping the card picks it; tapping the picked card again un-picks it.
  function makeChoosable(card, label, on, toggle) {
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-pressed', on ? 'true' : 'false');
    card.setAttribute('aria-label', label);
    card.addEventListener('click', (e) => { if (!e.target.closest('.svc-book')) toggle(); });
    card.addEventListener('keydown', (e) => {
      if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); }
    });
  }
  function smallCard(item, kind) {
    const isAddon = kind === 'addon';
    const on = isAddon ? state.addons.includes(item.id) : state.service === item.id;
    const price = isAddon ? range(item.priceMin, item.priceMax) : svcRange(item);
    const card = document.createElement('article');
    card.className = 'small-card choosable' + (isAddon ? ' addon-card' : '') + (on ? ' selected' : '');
    card.innerHTML = `<span class="check" aria-hidden="true">✓</span>
      <h3 class="svc-name">${PH.escape(item.label)}</h3>
      <p class="svc-desc">${PH.escape(item.desc)}</p>
      <p class="svc-meta">${price} | ${PH.escape(item.duration)}</p>
      <button class="svc-book" type="button">${isAddon ? (on ? 'Added ✓' : 'Add') : 'Book this service'}</button>`;
    if (isAddon) {
      makeChoosable(card, `Add-on: ${item.label}, ${price}`, on, () => toggleAddon(item.id));
      card.querySelector('.svc-book').addEventListener('click', () => toggleAddon(item.id));
    } else {
      makeChoosable(card, `${item.label}, ${price}`, on, () => pickService(item.id));
      card.querySelector('.svc-book').addEventListener('click', () => bookNow(item.id));
    }
    return card;
  }
  function renderServices() {
    const list = $('serviceList');
    list.innerHTML = '';
    C.services.filter((s) => !s.small).forEach((s) => {
      const card = document.createElement('article');
      const on = state.service === s.id;
      card.className = 'service-card choosable' + (on ? ' selected' : '');
      card.innerHTML = `<img class="svc-bg" src="${s.img}" alt="">
        ${s.badge ? `<span class="svc-badge">${PH.escape(s.badge)}</span>` : ''}
        <span class="check" aria-hidden="true">✓</span>
        <div class="svc-body">
          <h3 class="svc-name">${PH.escape(s.label)}</h3>
          <p class="svc-desc">${PH.escape(s.desc)}</p>
          <p class="svc-meta">${svcRange(s)} | ${PH.escape(s.duration.toUpperCase())}</p>
          <button class="svc-book" type="button">Book this service</button>
        </div>`;
      makeChoosable(card, `${s.label}, ${svcRange(s)}`, on, () => pickService(s.id));
      card.querySelector('.svc-book').addEventListener('click', () => bookNow(s.id));
      list.appendChild(card);
    });
    // Small cards, in the Canva order: Fill In, the two add-ons, then the removal services.
    const small = $('smallList');
    small.innerHTML = '';
    const smalls = C.services.filter((s) => s.small);
    smalls.slice(0, 1).forEach((s) => small.appendChild(smallCard(s, 'service')));
    C.addons.forEach((a) => small.appendChild(smallCard(a, 'addon')));
    smalls.slice(1).forEach((s) => small.appendChild(smallCard(s, 'service')));

    $('step-services').classList.toggle('has-choice', !!state.service);
    const any = !!state.service || state.addons.length > 0;
    $('servicesNext').hidden = !any;
    $('servicesHint').hidden = !(state.addons.length && !state.service);
  }
  $('servicesNext').addEventListener('click', () => {
    if (!state.service && !state.addons.length) return;
    state.servicesDecided = true;
    save();
    go('design');
  });

  // ---------- design tiers ----------
  function renderDesign() {
    const list = $('tierList');
    list.innerHTML = '';
    C.designTiers.forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tier choosable' + (state.design === t.id ? ' selected' : '');
      btn.setAttribute('aria-pressed', state.design === t.id ? 'true' : 'false');
      btn.innerHTML = `<span class="check" aria-hidden="true">✓</span>
        <span class="tier-text">
          <p class="tier-name">${PH.escape(t.label)}</p>
          <p class="tier-desc">${PH.escape(t.desc)}</p>
        </span>
        <span class="tier-photo">
          <img src="${t.img}" alt="${PH.escape(t.label)} nail design example" loading="lazy">
          <span class="tier-price">${tierRange(t)}</span>
        </span>`;
      btn.addEventListener('click', () => {
        state.design = state.design === t.id ? null : t.id;
        save();
        renderDesign();
      });
      list.appendChild(btn);
    });
    $('step-design').classList.toggle('has-choice', !!state.design);
    $('designNext').textContent = state.design ? 'NEXT' : 'SKIP';
  }
  $('designNext').addEventListener('click', () => {
    state.designDecided = true;
    save();
    go('details');
  });

  // ---------- policies ----------
  function renderPolicies() {
    $('agreeCheck').checked = state.agreed;
    $('policiesNext').disabled = !state.agreed;
  }
  $('agreeCheck').addEventListener('change', (e) => {
    state.agreed = e.target.checked;
    save();
    $('policiesNext').disabled = !state.agreed;
  });
  $('policiesNext').addEventListener('click', () => go('services'));

  // Customers see only the start time; the slot's end is for the admin's schedule.
  // ---------- details: form + calendar ----------
  const fields = { firstName: 'firstName', lastName: 'lastName', instagram: 'igUsername', email: 'email' };
  Object.entries(fields).forEach(([key, id]) => {
    $(id).addEventListener('input', (e) => {
      state[key] = e.target.value;
      save();
      updateDetailsButton();
    });
  });

  const today = new Date();
  const firstMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const lastMonth = new Date(today.getFullYear(), today.getMonth() + C.monthsAhead, 1);
  let viewMonth = new Date(firstMonth);
  const monthCache = {};   // 'YYYY-MM' -> { slots: {date: [...]}, error }
  let loadToken = 0;

  function monthKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }

  async function loadMonth(d, force) {
    const key = monthKey(d);
    if (monthCache[key] && !force) return monthCache[key];
    const from = PH.ymd(new Date(d.getFullYear(), d.getMonth(), 1));
    const to = PH.ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    const { data, error } = await db.rpc('get_available_slots', { p_from: from, p_to: to });
    if (error) return { slots: {}, error };
    const slots = {};
    (data || []).forEach((r) => {
      (slots[r.slot_date] = slots[r.slot_date] || []).push({
        start: r.start_time.slice(0, 5), end: r.end_time.slice(0, 5), squeeze: !!r.is_squeeze, taken: !!r.taken,
      });
    });
    monthCache[key] = { slots };
    return monthCache[key];
  }

  async function renderCalendar() {
    $('monthLabel').textContent = `${PH.MONTHS[viewMonth.getMonth()]} ${viewMonth.getFullYear()}`;
    $('prevMonth').disabled = viewMonth <= firstMonth;
    $('nextMonth').disabled = viewMonth >= lastMonth;

    const token = ++loadToken;
    const key = monthKey(viewMonth);
    if (!monthCache[key]) {
      drawGrid({ slots: {} }, true);
      $('calStatus').textContent = 'Loading open dates…';
    }
    const month = await loadMonth(viewMonth);
    if (token !== loadToken) return;
    drawGrid(month, false);
    if (month.error) {
      $('calStatus').textContent = "Couldn't load open dates. Check your connection and try again.";
    } else {
      const anyOpen = Object.values(month.slots).some((list) => (state.request ? list.length > 0 : list.some((s) => !s.taken)));
      $('calStatus').textContent = anyOpen ? '' : (state.request ? 'We\'re closed all of this month.' : 'No open dates this month.');
    }
    renderSlots();
  }

  function drawGrid(month, loading) {
    const grid = $('calGrid');
    grid.innerHTML = '';
    PH.DOW.forEach((d) => {
      const el = document.createElement('div');
      el.className = 'cal-dow';
      el.textContent = d;
      grid.appendChild(el);
    });
    const y = viewMonth.getFullYear();
    const m = viewMonth.getMonth();
    for (let i = 0; i < new Date(y, m, 1).getDay(); i++) grid.appendChild(document.createElement('div'));
    const days = new Date(y, m + 1, 0).getDate();
    // Normal booking: days with a free slot. Squeeze-in request: any day she
    // works (fully booked days included), so closed days stay greyed out.
    const req = !!state.request;
    const lastRequestDay = PH.ymd(new Date(Date.now() + REQUEST_DAYS * 864e5));
    const chosen = req ? state.request.date : state.date;
    for (let day = 1; day <= days; day++) {
      const key = PH.ymd(new Date(y, m, day));
      const list = month.slots[key] || [];
      const open = req ? list.length > 0 && key <= lastRequestDay : list.some((s) => !s.taken);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day' + (chosen === key ? ' selected' : '');
      btn.textContent = day;
      btn.disabled = loading || !open;
      btn.setAttribute('aria-label', `${PH.MONTHS[m]} ${day}${open ? '' : req ? ', closed' : ', not available'}`);
      if (open) {
        btn.addEventListener('click', () => {
          if (state.request) {
            state.request = { date: key, start: state.request.start || '' };
            save();
            drawGrid(month, false);
            renderRequest();
            updateDetailsButton();
            return;
          }
          if (state.date !== key) { state.date = key; state.slot = null; }
          save();
          drawGrid(month, false);
          renderSlots();
          updateDetailsButton();
        });
      }
      grid.appendChild(btn);
    }
  }

  function renderSlots() {
    const wrap = $('slotsWrap');
    wrap.innerHTML = '';
    wrap.classList.remove('has-choice');
    const month = monthCache[monthKey(viewMonth)];
    if (!state.date || !month || !state.date.startsWith(monthKey(viewMonth))) {
      $('dateLabel').hidden = true;
      return;
    }
    $('dateLabel').hidden = false;
    $('dateLabel').textContent = dateText(state.date);
    const list = month.slots[state.date] || [];
    // Drop a picked slot that has since been taken.
    if (state.slot && !list.some((s) => s.start === state.slot.start && !s.taken)) state.slot = null;
    if (!list.length) {
      wrap.innerHTML = '<p class="slots-empty">No times left on this day.</p>';
      return;
    }
    list.forEach((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const selected = state.slot && state.slot.start === s.start;
      btn.className = 'slot-btn' + (selected ? ' selected' : '');
      btn.disabled = s.taken;
      btn.innerHTML = `${PH.time12(s.start)}${s.squeeze ? '<small>Squeeze-in · ₱500 down payment</small>' : ''}`;
      if (!s.taken) {
        btn.addEventListener('click', () => {
          state.slot = { start: s.start, end: s.end, squeeze: s.squeeze };
          save();
          renderSlots();
          updateDetailsButton();
        });
      }
      wrap.appendChild(btn);
    });
    wrap.classList.toggle('has-choice', !!state.slot);
  }

  function updateDetailsButton() {
    $('detailsNext').disabled = !detailsValid();
    const emailBad = state.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.email);
    const reqErr = state.request ? requestProblem() : '';
    $('detailsError').textContent = emailBad ? 'Please check your email address.'
      : (reqErr && reqErr !== 'incomplete' ? reqErr : '');
  }

  // ---------- squeeze-in request ----------
  function renderRequest() {
    const on = !!state.request;
    $('slotPicker').hidden = on;
    $('squeezeIntro').hidden = !on;
    $('squeezeCard').hidden = !on;
    if (!on) return;
    $('sqDateLabel').textContent = state.request.date ? dateText(state.request.date) : 'Pick a day on the calendar';
    $('sqDateLabel').classList.toggle('placeholder', !state.request.date);
    $('sqTime').value = state.request.start || '';
  }
  // A day only counts if she works it (it has slots, booked or not).
  function worksOn(ymd) {
    const month = ymd && monthCache[ymd.slice(0, 7)];
    return !!(month && (month.slots[ymd] || []).length);
  }
  $('squeezeOpen').addEventListener('click', () => {
    state.request = { date: worksOn(state.date) ? state.date : '', start: '' };
    save();
    renderRequest();
    updateDetailsButton();
    renderCalendar();
    $('squeezeIntro').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('squeezeCancel').addEventListener('click', () => {
    state.request = null;
    save();
    renderRequest();
    updateDetailsButton();
    renderCalendar();
  });
  $('sqTime').addEventListener('input', () => {
    if (!state.request) return;
    state.request = { date: state.request.date || '', start: $('sqTime').value };
    save();
    updateDetailsButton();
  });

  function renderDetails() {
    Object.entries(fields).forEach(([key, id]) => { $(id).value = state[key]; });
    const shownDate = (state.request && state.request.date) || state.date;
    if (shownDate) {
      const d = PH.parseYmd(shownDate);
      const m = new Date(d.getFullYear(), d.getMonth(), 1);
      if (m >= firstMonth && m <= lastMonth) viewMonth = m;
    }
    renderRequest();
    updateDetailsButton();
    renderCalendar();
  }

  $('prevMonth').addEventListener('click', () => {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1);
    renderCalendar();
  });
  $('nextMonth').addEventListener('click', () => {
    viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1);
    renderCalendar();
  });
  $('detailsNext').addEventListener('click', () => { if (detailsValid()) go('confirm'); });

  // ---------- confirm & pay ----------
  function renderConfirm() {
    const tier = findTier(state.design);
    const rows = [
      ['Name', `${state.firstName.trim()} ${state.lastName.trim()}`],
      ['Instagram', state.instagram.trim()],
      state.email.trim() ? ['Email', state.email.trim()] : null,
      ['Date', dateText(picked().date)],
      ['Time', PH.time12(picked().start) + (state.request ? ' (requested)' : '')],
      ['Service', serviceText()],
      ['Design', tier ? tier.label : 'None'],
    ].filter(Boolean);
    $('summaryList').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${PH.escape(v)}</dd>`).join('');
    $('summaryTotal').textContent = totalText();
    $('downPaymentText').textContent = `${PH.peso(downPayment())} DOWN PAYMENT${picked().squeeze ? ' (squeeze-in)' : ''}`;
    $('requestNote').hidden = !state.request;
    renderPayTabs();
    showReceipt();
    $('confirmError').textContent = '';
  }

  function renderPayTabs() {
    const tabs = $('payTabs');
    tabs.innerHTML = '';
    C.paymentMethods.forEach((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pay-tab' + (m.id === state.payment ? ' active' : '');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', m.id === state.payment ? 'true' : 'false');
      b.textContent = m.label;
      b.addEventListener('click', () => { state.payment = m.id; save(); renderPayTabs(); });
      tabs.appendChild(b);
    });
    const m = findPay(state.payment);
    $('qrImage').src = m.img;
    $('qrImage').alt = `${m.label} QR code`;
    $('accountName').textContent = m.accountName;
  }

  let previewUrl = '';
  function showReceipt() {
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ''; }
    if (receiptFile) {
      $('fileNameText').textContent = receiptFile.name;
      previewUrl = URL.createObjectURL(receiptFile);
      $('filePreviewImg').src = previewUrl;
      $('filePreview').hidden = false;
    } else {
      $('fileNameText').textContent = 'No file selected';
      $('filePreview').hidden = true;
      $('receiptFile').value = '';
    }
    $('submitBtn').disabled = !receiptFile;
  }
  $('filePreviewImg').addEventListener('error', () => { $('filePreviewImg').removeAttribute('src'); });
  $('receiptFile').addEventListener('change', (e) => {
    const f = e.target.files[0];
    $('confirmError').textContent = '';
    if (f && f.type && !f.type.startsWith('image/')) {
      $('confirmError').textContent = 'Please choose an image of your receipt.';
      receiptFile = null;
    } else if (f && f.size > 20 * 1024 * 1024) {
      $('confirmError').textContent = 'That image is too large (max 20MB).';
      receiptFile = null;
    } else {
      receiptFile = f || null;
    }
    showReceipt();
  });
  $('removeFileBtn').addEventListener('click', () => { receiptFile = null; showReceipt(); });

  $('submitBtn').addEventListener('click', async () => {
    if (PREVIEW) { $('confirmError').textContent = 'Preview only: nothing was submitted.'; return; }
    if (!receiptFile || !detailsValid()) return;
    const btn = $('submitBtn');
    const err = $('confirmError');
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'UPLOADING RECEIPT…';

    try {
      // 1. Upload the receipt
      const ext = (receiptFile.name.split('.').pop() || 'jpg').toLowerCase();
      const safeExt = /^[a-z0-9]{1,5}$/.test(ext) ? ext : 'jpg';
      const when = picked();
      const path = `${when.date}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${safeExt}`;
      const up = await db.storage.from('receipts').upload(path, receiptFile, {
        cacheControl: '3600', upsert: false, contentType: receiptFile.type || 'application/octet-stream',
      });
      if (up.error) throw up.error;
      const receiptUrl = db.storage.from('receipts').getPublicUrl(path).data.publicUrl;

      // 2. Save the booking (the database checks the slot is still free)
      btn.textContent = 'SUBMITTING…';
      const s = findService(state.service);
      const tier = findTier(state.design);
      const { data, error } = await db.rpc(when.request ? 'create_squeeze_request' : 'create_booking', {
        p_date: when.date,
        p_start: when.start,
        p_first_name: state.firstName.trim(),
        p_last_name: state.lastName.trim(),
        p_instagram: state.instagram.trim(),
        p_email: state.email.trim(),
        p_service: s ? s.label : chosenAddons().map((a) => a.label).join(' & '),
        p_additional: s && state.addons.length ? chosenAddons().map((a) => `${a.label} (${range(a.priceMin, a.priceMax)})`).join(', ') : null,
        p_design: tier ? tier.label : null,
        p_total_price: totals().max,
        p_payment_method: findPay(state.payment).label,
        p_receipt_url: receiptUrl,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;

      // 3. Email the studio (a failed email doesn't undo the booking)
      try {
        await emailjs.send(C.emailjs.serviceId, C.emailjs.templateId, {
          booking_id: row ? row.booking_id : '',
          client_name: `${state.firstName.trim()} ${state.lastName.trim()}`,
          instagram: state.instagram.trim() || 'None',
          email: state.email.trim() || 'None',
          booking_date: dateText(when.date),
          booking_time: when.request
            ? `SQUEEZE-IN REQUEST: ${PH.time12(when.start)} (please accept, reschedule or refund)`
            : (row ? row.time_label : PH.slotLabel(when.start, when.end)),
          service: serviceText(),
          additional: chosenAddons().map((a) => a.label).join(', ') || 'None',
          design: tier ? tier.label : 'None',
          total_price: totalText(),
          down_payment: PH.peso(row ? row.down_payment : downPayment()),
          payment_method: findPay(state.payment).label,
          receipt_url: receiptUrl,
          admin_url: `${C.siteUrl}/admin.html?booking=${row ? row.booking_id : ''}`,
        });
      } catch (mailErr) {
        console.warn('Booking saved, but the email notification failed:', PH.errorText(mailErr));
      }

      state.done = {
        firstName: state.firstName.trim(),
        when: whenText(when),
        request: when.request,
      };
      receiptFile = null;
      Object.keys(monthCache).forEach((k) => delete monthCache[k]);
      save();
      go('done');
    } catch (e) {
      const msg = PH.errorText(e);
      err.textContent = `Booking failed: ${msg}`;
      if (/no longer available|just booked|already open|already taken|in the future|next 3 months|closed that day/i.test(msg)) {
        Object.keys(monthCache).forEach((k) => delete monthCache[k]);
        if (!state.request) state.slot = null;
        save();
        err.innerHTML = `${PH.escape(msg)} <a href="#details">Pick another time</a>`;
      }
    } finally {
      btn.textContent = 'SUBMIT BOOKING';
      btn.disabled = !receiptFile;
    }
  });

  // ---------- done ----------
  function renderDone() {
    const d = state.done || {};
    $('doneText').innerHTML = `Thank you${d.firstName ? ', <strong>' + PH.escape(d.firstName) + '</strong>' : ''}! Your ${d.request ? 'squeeze-in request' : 'booking request'} for <strong>${PH.escape(d.when || '')}</strong> has been submitted.`;
    $('doneNote').textContent = d.request
      ? "We'll check if we can fit you in and message you to confirm, suggest a new time, or refund your down payment."
      : "We'll review your payment and send you a confirmation message once your booking is confirmed.";
  }

  if (PREVIEW) {
    const bar = document.createElement('div');
    bar.className = 'preview-bar';
    bar.textContent = 'Preview with sample details. Bookings can\'t be submitted here.';
    document.body.prepend(bar);
  }

  render();
})();
