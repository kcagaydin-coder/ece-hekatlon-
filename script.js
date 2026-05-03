/* ─────── COUNTDOWN ─────── */
const startTarget = new Date(window.__hekStart || "2026-05-05T09:00:00+03:00").getTime();
const endTarget   = new Date(window.__hekEnd   || "2026-05-06T16:35:00+03:00").getTime();

const els = {
  d: document.getElementById("cd-days"),
  h: document.getElementById("cd-hours"),
  m: document.getElementById("cd-mins"),
  s: document.getElementById("cd-secs"),
};
const labelEl = document.getElementById("cd-label");
const gridEl  = document.getElementById("cd-grid");

function pad(n) { return String(Math.max(0, n)).padStart(2, "0"); }

function showCompleted() {
  if (!gridEl) return;
  gridEl.innerHTML =
    '<span class="bcd-completed">EDITION 01 TAMAMLANDI · TEŞEKKÜRLER</span>';
  if (labelEl) {
    labelEl.innerHTML =
      '<span class="live-dot"></span> EDITION 02 İÇİN BÜLTENE KAYIT OL';
  }
}

function showLive() {
  if (labelEl) {
    labelEl.innerHTML =
      '<span class="live-dot"></span> ETKİNLİK CANLI · 5–6 MAYIS 2026';
  }
  els.d.textContent = "00";
  els.h.textContent = "00";
  els.m.textContent = "00";
  els.s.textContent = "00";
}

function tick() {
  const now = Date.now();

  if (now >= endTarget) {
    showCompleted();
    return false;
  }
  if (now >= startTarget) {
    showLive();
    return true;
  }

  const diff = startTarget - now;
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  els.d.textContent = pad(days);
  els.h.textContent = pad(hours);
  els.m.textContent = pad(mins);
  els.s.textContent = pad(secs);
  return true;
}

if (tick()) {
  const interval = setInterval(() => {
    if (!tick()) clearInterval(interval);
  }, 1000);
}

/* ─────── NAV SCROLL STATE ─────── */
const nav = document.getElementById("nav");
window.addEventListener("scroll", () => {
  nav.classList.toggle("scrolled", window.scrollY > 30);
});

/* ─────── CURSOR BLOB ─────── */
const blob = document.getElementById("cursorBlob");
let mx = window.innerWidth / 2, my = window.innerHeight / 2;
let bx = mx, by = my;

window.addEventListener("mousemove", (e) => {
  mx = e.clientX;
  my = e.clientY;
});

function loopBlob() {
  bx += (mx - bx) * 0.08;
  by += (my - by) * 0.08;
  blob.style.left = bx + "px";
  blob.style.top = by + "px";
  requestAnimationFrame(loopBlob);
}
loopBlob();

/* ─────── REVEAL ON SCROLL ─────── */
const revealTargets = document.querySelectorAll(
  ".section-head, .ex-card, .goal, .ws, .role-card, .day, .member, .cta-inner, .lead"
);
revealTargets.forEach((el) => el.classList.add("reveal"));

const io = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("in");
        io.unobserve(entry.target);
      }
    });
  },
  { threshold: 0.12, rootMargin: "0px 0px -60px 0px" }
);
revealTargets.forEach((el) => io.observe(el));

/* ─────── SMOOTH SCROLL FOR HASH LINKS ─────── */
document.querySelectorAll('a[href^="#"]').forEach((a) => {
  a.addEventListener("click", (e) => {
    const id = a.getAttribute("href");
    if (id.length > 1 && document.querySelector(id)) {
      e.preventDefault();
      document.querySelector(id).scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
});
