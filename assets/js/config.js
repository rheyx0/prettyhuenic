// Shared settings for the booking site and the admin page.
// Prices and service text live here: edit this file to change them.

window.PH_CONFIG = {
  supabaseUrl: 'https://dipiotassuaozfqmfzpw.supabase.co',
  supabaseKey: 'sb_publishable_w4vNLJQDLJ07F2lod0aKgg_MguhnBfj',

  emailjs: {
    publicKey: '1HdCPV65cSqabsv8m',
    serviceId: 'service_pyhcheo',
    templateId: 'template_y4w599c',
  },

  siteUrl: 'https://prettyhuenic.netlify.app',

  // Main services: the customer picks ONE (or Removal on its own).
  services: [
    {
      id: 'softgel',
      label: 'Soft Gel Extensions',
      price: 1000,
      img: 'assets/img/svc-softgel.webp',
      desc: 'Add instant length using lightweight full nail tips for a natural look.',
    },
    {
      id: 'builder',
      label: 'Builder Gel / Hard Gel Overlay',
      price: 900,
      img: 'assets/img/svc-builder.webp',
      desc: 'Flexible strength for natural nails. Ideal for weak or brittle nails that need support without added length.',
      note: 'Hard Gel Overlay: strong, rigid protection, best for maximum durability and longer wear.',
    },
    {
      id: 'hardgel',
      label: 'Hard Gel Extensions / Dual Form',
      price: 1100,
      img: 'assets/img/svc-hardgel.webp',
      desc: 'Durable nail extension using hard gel to add length, strength, and structure to the natural nail. Dual Form uses a mold to create a clean, even extension.',
    },
    {
      id: 'fillin',
      label: 'Fill In',
      price: 700,
      small: true,
      desc: 'Maintenance and refill for grown-out gel overlay & extensions.',
    },
  ],

  // Removal can be added to any service, or booked on its own.
  removal: {
    id: 'removal',
    label: 'Removal',
    priceMin: 200,
    priceMax: 300,
    desc: 'Safe removal of existing nail enhancement',
  },

  designTiers: [
    { id: 'classic',   label: 'Classic',    price: 399, img: 'assets/img/tier-classic.webp',   desc: 'Plain/solid colors and plain cat-eye designs' },
    { id: 'advance',   label: 'Advance',    price: 499, img: 'assets/img/tier-advance.webp',   desc: 'Full-set chrome, French tips, simple nail art, and minimal gems' },
    { id: 'intricate', label: 'Intricate',  price: 599, img: 'assets/img/tier-intricate.webp', desc: 'Detailed nail art, chrome, gems, and 3D elements' },
    { id: 'fullmax',   label: 'Full / Max', price: 699, img: 'assets/img/tier-fullmax.webp',   desc: 'Fully glammed sets with elaborate nail art, multiple embellishments, layered details, and 3D elements' },
  ],

  paymentMethods: [
    { id: 'gcash',  label: 'GCash',         img: 'assets/gcash-qr.jpg',  accountName: 'Pretty Huenic Nail Studio' },
    { id: 'gotyme', label: 'GoTyme',        img: 'assets/gotyme-qr.jpg', accountName: 'Pretty Huenic Nail Studio' },
    { id: 'bank',   label: 'Bank Transfer', img: 'assets/bank.png',      accountName: 'Pretty Huenic Nail Studio' },
  ],

  downPayment: { regular: 300, squeeze: 500 },

  // How far ahead customers can browse the calendar.
  monthsAhead: 3,
};

// Small helpers shared by both pages.
window.PH = {
  peso(n) {
    return '₱' + Number(n).toLocaleString('en-PH');
  },
  // 'HH:MM[:SS]' -> '4:00 PM'
  time12(t) {
    const [h, m] = String(t).split(':').map(Number);
    const ap = h >= 12 ? 'PM' : 'AM';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}:${String(m).padStart(2, '0')} ${ap}`;
  },
  slotLabel(start, end) {
    return `${PH.time12(start)} – ${PH.time12(end)}`;
  },
  // Date -> 'YYYY-MM-DD' in local time
  ymd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  parseYmd(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  },
  MONTHS: ['January','February','March','April','May','June','July','August','September','October','November','December'],
  DOW: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],
  DOW_FULL: ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'],
  errorText(err) {
    if (!err) return 'Something went wrong.';
    if (typeof err === 'string') return err;
    for (const k of ['message', 'text', 'details', 'hint', 'error_description']) {
      if (typeof err[k] === 'string' && err[k].trim()) return err[k];
    }
    return 'Something went wrong.';
  },
  escape(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  },
};
