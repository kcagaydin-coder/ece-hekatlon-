/* ─────────────────────────────────────────────
   ADMIN.JS — Dereli Hekatlon admin panel
   - schema-driven form generation
   - localStorage state
   - live iframe preview via __hekApplyEdits
   - JSON export/import
   ───────────────────────────────────────────── */
(function () {
  "use strict";

  const STORE_KEY = "hekatlonEdits";

  /* ────────── helpers ────────── */
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const escHtml = (s = "") => String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  /* ────────── state ────────── */
  const ETAG_KEY = "hekatlonEditsEtag";
  const API_URL = "/api/edits";
  let edits = {};
  let currentEtag = localStorage.getItem(ETAG_KEY) || null;
  let serverSyncTimer = null;
  let lastServerSyncOk = true;
  try { edits = JSON.parse(localStorage.getItem(STORE_KEY) || "{}"); }
  catch (e) { edits = {}; }

  /* ────────── AUTH (custom session cookie) ────────── */
  const loginOverlay = document.getElementById("login-overlay");
  const loginForm = document.getElementById("login-form");
  const loginUsername = document.getElementById("login-username");
  const loginPassword = document.getElementById("login-password");
  const loginError = document.getElementById("login-error");
  const loginSubmit = document.getElementById("login-submit");

  function showLogin(msg) {
    if (loginOverlay) loginOverlay.style.display = "flex";
    if (loginError) loginError.textContent = msg || "";
    if (loginUsername && !loginUsername.value) loginUsername.focus();
  }
  function hideLogin() {
    if (loginOverlay) loginOverlay.style.display = "none";
    if (loginError) loginError.textContent = "";
    if (loginPassword) loginPassword.value = "";
  }

  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = (loginUsername.value || "").trim();
      const password = loginPassword.value || "";
      if (!username || !password) return;
      loginError.textContent = "";
      loginSubmit.disabled = true;
      const oldText = loginSubmit.textContent;
      loginSubmit.textContent = "Giriş yapılıyor…";
      try {
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          loginError.textContent = res.status === 401
            ? "Kullanıcı adı veya şifre hatalı"
            : (data.error || ("Hata: " + res.status));
          return;
        }
        hideLogin();
        await initFromServer();
      } catch (err) {
        loginError.textContent = "Bağlantı hatası: " + err.message;
      } finally {
        loginSubmit.disabled = false;
        loginSubmit.textContent = oldText;
      }
    });
  }

  const logoutBtn = document.getElementById("btn-logout");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      if (!confirm("Çıkış yapılsın mı?")) return;
      try {
        await fetch("/api/logout", { method: "POST" });
      } catch (_) {}
      // Clear local state
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem(ETAG_KEY);
      edits = {};
      currentEtag = null;
      showLogin("Çıkış yapıldı.");
    });
  }

  // Try to load latest from server on init (so admin sees what visitors see)
  async function initFromServer() {
    try {
      // First check if we have a valid session
      const meRes = await fetch("/api/me", { cache: "no-store" });
      if (meRes.status === 401) {
        showLogin();
        return;
      }
      hideLogin();

      const res = await fetch(API_URL, { cache: "no-store" });
      if (!res.ok) {
        setSyncStatus("error");
        return;
      }
      const data = await res.json();
      const et = res.headers.get("ETag");
      if (et) {
        currentEtag = et;
        localStorage.setItem(ETAG_KEY, et);
      }
      if (JSON.stringify(data) !== JSON.stringify(edits)) {
        edits = data;
        localStorage.setItem(STORE_KEY, JSON.stringify(edits));
        if (typeof currentSection !== "undefined" && currentSection) renderFields(currentSection.fields);
        if (typeof renderSidebar === "function") renderSidebar();
        refreshPreview();
        toast("Sunucudaki son hâl yüklendi", "success");
      }
      setSyncStatus("ok");
    } catch (e) {
      console.warn("[admin] initial server fetch failed:", e.message);
      setSyncStatus("offline");
    }
  }
  initFromServer();

  function saveState() {
    localStorage.setItem(STORE_KEY, JSON.stringify(edits));
    flashSaving();
    refreshPreview();
    // Debounced server sync
    clearTimeout(serverSyncTimer);
    serverSyncTimer = setTimeout(syncToServer, 800);
  }

  async function syncToServer() {
    setSyncStatus("syncing");
    try {
      const headers = { "Content-Type": "application/json" };
      if (currentEtag) headers["If-Match"] = currentEtag;
      const res = await fetch(API_URL, {
        method: "PUT",
        headers,
        body: JSON.stringify(edits),
      });
      if (res.status === 401) {
        setSyncStatus("auth");
        toast("Oturum sona erdi — yeniden giriş", "error");
        showLogin("Oturum süresi doldu, tekrar giriş yap.");
        return;
      }
      if (res.status === 409) {
        const data = await res.json();
        const useServer = confirm(
          "Başka bir editör değişiklik kaydetmiş. Sunucudakini yükleyip kendi değişikliklerini kaybetmek için TAMAM, kendi değişikliklerini zorla yazmak için İPTAL."
        );
        if (useServer) {
          edits = data.current || {};
          currentEtag = data.currentEtag;
          localStorage.setItem(STORE_KEY, JSON.stringify(edits));
          localStorage.setItem(ETAG_KEY, currentEtag);
          if (currentSection) renderFields(currentSection.fields);
          renderSidebar();
          refreshPreview();
          setSyncStatus("ok");
        } else {
          currentEtag = data.currentEtag;
          syncToServer();
        }
        return;
      }
      if (!res.ok) {
        setSyncStatus("error");
        const errBody = await res.text().catch(() => "");
        toast("Kayıt başarısız: " + res.status + " " + errBody.slice(0, 100), "error");
        return;
      }
      const result = await res.json();
      if (result.etag) {
        currentEtag = result.etag;
        localStorage.setItem(ETAG_KEY, currentEtag);
      }
      setSyncStatus("ok");
      lastServerSyncOk = true;
    } catch (e) {
      console.warn("[admin] sync failed:", e.message);
      setSyncStatus("offline");
      lastServerSyncOk = false;
    }
  }

  function setSyncStatus(state) {
    const el = document.getElementById("save-status");
    if (!el) return;
    el.classList.remove("saving", "saved", "error", "offline", "auth");
    const text = el.querySelector(".save-text");
    if (state === "syncing") {
      el.classList.add("saving");
      if (text) text.textContent = "yayınlanıyor…";
    } else if (state === "ok") {
      el.classList.add("saved");
      if (text) text.textContent = "yayında ✓";
    } else if (state === "offline") {
      el.classList.add("error");
      if (text) text.textContent = "bağlantı yok ⚠";
    } else if (state === "auth") {
      el.classList.add("error");
      if (text) text.textContent = "yetki yok ⚠";
    } else if (state === "error") {
      el.classList.add("error");
      if (text) text.textContent = "hata ⚠";
    }
  }

  function setEdit(key, value) {
    if (value === "" || value === null || value === undefined) {
      delete edits[key];
    } else {
      edits[key] = value;
    }
    saveState();
  }

  function getEdit(key, def) {
    return edits[key] !== undefined ? edits[key] : def;
  }

  /* ────────── SCHEMA ────────── */
  // Helper to build text/textarea field
  const f = (key, label, type, def, hint) => ({ key, label, type, default: def, hint });

  // Workshop fields generator
  function wsFields(i, defaults) {
    return [
      f(`ws.${i}.color`, "Renk teması", "select", defaults.color, "lime/amber/violet/pink/cyan", { options: ["amber", "pink", "cyan", "lime", "violet"] }),
      f(`ws.${i}.num`,   "Numara", "text", defaults.num),
      f(`ws.${i}.tag`,   "Tag (üst etiket)", "text", defaults.tag),
      f(`ws.${i}.title`, "Başlık (HTML)", "html", defaults.title),
      f(`ws.${i}.hook`,  "Çağrı sözü (hook)", "textarea", defaults.hook),
      f(`ws.${i}.intro`, "Açıklama paragrafı (HTML)", "html", defaults.intro),
      f(`ws.${i}.agendaLabel`, "Gündem etiketi (HTML)", "html", defaults.agendaLabel),
      f(`ws.${i}.agenda`, "Gündem maddeleri (her satır = 1 madde)", "list", defaults.agenda),
      f(`ws.${i}.extra1Label`, "Ek kutu 1 - etiket", "text", defaults.extra1Label),
      f(`ws.${i}.extra1Body`, "Ek kutu 1 - içerik (HTML, etiket dahil)", "html", defaults.extra1Body),
      f(`ws.${i}.extra2Label`, "Ek kutu 2 - etiket", "text", defaults.extra2Label),
      f(`ws.${i}.extra2Body`, "Ek kutu 2 - içerik (HTML, etiket dahil)", "html", defaults.extra2Body),
      f(`ws.${i}.rolesLabel`, "Roller etiketi", "text", defaults.rolesLabel),
      f(`ws.${i}.roles`, "Roller bloğu (HTML, etiket dahil)", "html", defaults.roles),
    ].map(o => Object.assign(o, o.options ? { options: o.options } : {}));
  }

  const SCHEMA = [
    {
      id: "meta", label: "Meta", icon: "◇",
      desc: "Sayfa başlığı, sosyal medya açıklaması.",
      fields: [
        f("meta.title", "Sayfa başlığı (browser tab)", "text", "Dereli Düşünce Hekatlonu '26 — KİM NE DER?"),
      ],
    },
    {
      id: "hero", label: "Hero", icon: "◆",
      desc: "Sayfanın en üstündeki ilk ekran. Slogan, durum, tarih, sayaç ve istatistik şeridi.",
      fields: [
        f("hero.edition", "Edition bilgisi (üst sol)", "text", "EDITION 01 / MUAMMER DERELİ FEN LİSESİ · İZMİT '26"),
        f("hero.status",  "Durum pill (üst sağ)",       "text", "BAŞVURULAR KAPANDI"),
        f("hero.tag",     "Tag (başlık üstündeki kapsül)", "text", "Dereli Düşünce Hekatlonu '26 · sürdürülebilirlik"),
        f("hero.titleHTML", "Ana başlık (HTML, satırlar)", "html",
          '<span class="line">Kim</span>\n<span class="line"><em>ne</em> der<span class="period">?</span></span>'),
        f("hero.subtitle", "Alt yazı (sub)", "textarea",
          "Muammer Dereli Fen Lisesi'nin düzenlediği liselerarası düşünce hekatlonu — beş atölye, on oturum, sayısız rol. Günümüz dünya sorunlarına lise öğrencileriyle çözüm arıyoruz."),
      ],
    },
    {
      id: "hero-date", label: "Hero · Date Stamp", icon: "◆",
      desc: "Hero'nun sağındaki tarih damgası.",
      fields: [
        f("hero.dateLabel",  "Üst etiket", "text", "SAVE THE DATE"),
        f("hero.dateDay1",   "Gün 1", "text", "05"),
        f("hero.dateDay2",   "Gün 2", "text", "06"),
        f("hero.dateMonth",  "Ay/Yıl", "text", "MAYIS · 2026"),
        f("hero.dateFootL",  "Alt sol", "text", "İZMİT / KOCAELİ"),
        f("hero.dateFootR",  "Alt sağ", "text", "2 GÜN / 10 OTURUM"),
      ],
    },
    {
      id: "hero-cd", label: "Hero · Sayaç + Stats", icon: "◆",
      desc: "Hero'nun altındaki şerit: canlı sayaç ve istatistikler.",
      fields: [
        f("hero.bandLabel", "Sayaç etiketi (HTML)", "html",
          '<span class="live-dot"></span> ETKİNLİĞE KALAN'),
        f("countdown.startDate", "Sayaç başlangıç (ISO 8601)", "text",
          "2026-05-05T09:00:00+03:00",
          "Örnek: 2026-05-05T09:00:00+03:00 — sayaç bu tarihe kadar geri sayar."),
        f("countdown.endDate", "Sayaç bitiş (ISO 8601)", "text",
          "2026-05-06T16:35:00+03:00",
          "Bu tarih geçince 'EDITION 01 TAMAMLANDI' mesajı görünür."),
        f("hero.stat1Value", "Stat 1 değer", "text", "05"),
        f("hero.stat1Label", "Stat 1 etiket", "text", "atölye"),
        f("hero.stat2Value", "Stat 2 değer", "text", "10"),
        f("hero.stat2Label", "Stat 2 etiket", "text", "oturum"),
        f("hero.stat3Value", "Stat 3 değer", "text", "100"),
        f("hero.stat3Label", "Stat 3 etiket", "text", "katılımcı"),
        f("hero.stat4Value", "Stat 4 değer", "text", "∞"),
        f("hero.stat4Label", "Stat 4 etiket", "text", "rol"),
      ],
    },
    {
      id: "marquee", label: "Marquee Şerit", icon: "◇",
      desc: "Hero altındaki kayan başlık şeridi.",
      fields: [
        {
          key: "marquee.items", label: "Şerit maddeleri", type: "list",
          default: ["KİM NE DER?", "ÇEVRE & İKLİM", "SAVAŞ & GÖÇ", "GELECEK KAYGISI", "KÜLTÜR & TOPLUM", "EKONOMİK EŞİTSİZLİKLER", "KİM NE DER?", "ÇEVRE & İKLİM", "SAVAŞ & GÖÇ", "GELECEK KAYGISI", "KÜLTÜR & TOPLUM", "EKONOMİK EŞİTSİZLİKLER"],
          hint: "Her satır şeritte bir öğe. ◇ otomatik eklenir.",
        },
      ],
    },
    {
      id: "about", label: "Nedir? Bölümü", icon: "◆",
      desc: "Hackathon nedir, nasıl çalışır — 4 adımlı süreç açıklaması.",
      fields: [
        f("about.eyebrow", "Eyebrow (üst etiket)", "text", "01 — kavram"),
        f("about.title",   "Bölüm başlığı (HTML)", "html", 'Düşünce <em>hekatlonu</em> nedir?'),
        f("about.lead",    "Ana paragraf (HTML)", "html",
          'Hekatlon, "hack" ve "marathon" kelimelerinin birleşiminden doğar; klasik anlamıyla kısa sürede bir prototip üretilen maraton etkinliğidir. <strong>Dereli Düşünce Hekatlonu</strong> ise kodun yerine <em>fikri</em> koyar: katılımcılar filozof, bilim insanı, sanatçı veya tarihçi gibi rolleri üstlenerek günümüz dünya sorunlarını tartışır, iki gün boyunca somut çözüm raporları ve sanatsal ürünler ortaya çıkarır.'),
        f("about.card1Num",   "Kart 1 · numara", "text", "/01"),
        f("about.card1Title", "Kart 1 · başlık", "text", "Başvuru"),
        f("about.card1Body",  "Kart 1 · içerik", "html",
          'İlgili adaylar başvuru formunu doldurur, neden katılmak istediklerini anlatan bir <em>mektup</em> ve daha önceki deneyimlerini paylaşır.'),
        f("about.card2Num",   "Kart 2 · numara", "text", "/02"),
        f("about.card2Title", "Kart 2 · başlık", "text", "Seçim"),
        f("about.card2Body",  "Kart 2 · içerik", "html",
          'Hekatlon Kurulu, başvuruları mektup ve deneyim üzerinden değerlendirir. Yeterli görülen adaylar etkinliğe <em>kabul edilir.</em>'),
        f("about.card3Num",   "Kart 3 · numara", "text", "/03"),
        f("about.card3Title", "Kart 3 · başlık", "text", "Rol & Atölye"),
        f("about.card3Body",  "Kart 3 · içerik", "html",
          'Kabul edilen katılımcılara atölyeleri ve rolleri e-posta ile iletilir. Katılımcılar kendi rollerini araştırarak <em>etkinliğe hazırlanır.</em>'),
        f("about.card4Num",   "Kart 4 · numara", "text", "/04"),
        f("about.card4Title", "Kart 4 · başlık", "text", "Etkinlik"),
        f("about.card4Body",  "Kart 4 · içerik", "html",
          'İki gün boyunca tartışma, eser analizi ve aktiviteler eşliğinde her atölye ortak bir <em>sonuç kağıdı</em> ve sanatsal ürün ortaya çıkarır.'),
      ],
    },
    {
      id: "goals", label: "Niye? (Hedefler)", icon: "◆",
      desc: "Etkinliğin 6 amacı.",
      fields: [
        f("goals.g1.icon",  "Hedef 1 · ikon", "text", "✱"),
        f("goals.g1.title", "Hedef 1 · başlık", "text", "Farklı bakış açılarını buluşturmak"),
        f("goals.g1.body",  "Hedef 1 · içerik (HTML)", "html",
          'Kocaeli ilinin farklı liselerinden, farklı sosyo-kültürel altyapılara sahip öğrencileri bir araya getirerek <em>etkileşim ve öğrenme ortamını</em> zenginleştirmek.'),
        f("goals.g2.icon",  "Hedef 2 · ikon", "text", "◈"),
        f("goals.g2.title", "Hedef 2 · başlık", "text", "İfade ve iş birliği becerisi"),
        f("goals.g2.body",  "Hedef 2 · içerik (HTML)", "html",
          'Tartışma, hitabet, ikna ve iş birliği becerilerini geliştirmek; öğrencilerin bireysel ifade <em>özgüvenini</em> artırmak.'),
        f("goals.g3.icon",  "Hedef 3 · ikon", "text", "⌖"),
        f("goals.g3.title", "Hedef 3 · başlık", "text", "Kriz yönetimi pratiği"),
        f("goals.g3.body",  "Hedef 3 · içerik (HTML)", "html",
          'Son dakika gelişen kriz senaryoları üzerinden öğrencilerin <em>analitik düşünme, hızlı karar alma</em> ve sosyal uyum becerilerini geliştirmek.'),
        f("goals.g4.icon",  "Hedef 4 · ikon", "text", "⟁"),
        f("goals.g4.title", "Hedef 4 · başlık", "text", "Yaratıcılık ve sanatsal ifade"),
        f("goals.g4.body",  "Hedef 4 · içerik (HTML)", "html",
          'Yalnızca sosyal ve akademik becerilerin değil, <em>sanatsal ifade gücünün</em> de ön plana çıkarılması; yaratıcılık ve özgüven gelişimi.'),
        f("goals.g5.icon",  "Hedef 5 · ikon", "text", "◆"),
        f("goals.g5.title", "Hedef 5 · başlık", "text", "Küresel sorunlara bilinç"),
        f("goals.g5.body",  "Hedef 5 · içerik (HTML)", "html",
          'İnsan hakları, çevresel sürdürülebilirlik, toplumsal eşitlik ve barış gibi <em>küresel ölçekteki sorunlar</em> üzerine düşünmeyi teşvik etmek.'),
        f("goals.g6.icon",  "Hedef 6 · ikon", "text", "▲"),
        f("goals.g6.title", "Hedef 6 · başlık", "text", "Sürdürülebilir çözüm önerileri"),
        f("goals.g6.body",  "Hedef 6 · içerik (HTML)", "html",
          'Tartışmalar sonucunda yalnızca kısa vadeli değil, uzun vadede de uygulanabilir, <em>sürdürülebilir nitelikte çözümler</em> ve sonuç raporları üretmek.'),
      ],
    },
    {
      id: "ws-1", label: "Atölye 01 · Çevre/İklim (EN)", icon: "◇",
      desc: "İngilizce yürütülen Environmental & Climate Crisis atölyesi.",
      fields: wsFields(1, {
        color: "lime", num: "01", tag: "in english",
        title: "Environmental &amp; Climate Crisis",
        hook: '"The environment doesn\'t speak — but the data screams."',
        intro: "The only workshop conducted entirely in <strong>English</strong>. Drawing from the IPCC reports, we discuss the global warming, the shift from fossil fuels to renewables, water scarcity and the food security crisis, environmental pollution at both individual and governmental levels, and how technological advancements can either relieve or worsen the climate crisis.",
        agendaLabel: '<span>?</span> Agenda items:',
        agenda: ["The social, economic and health-based effects of global warming on human life", "The causes of and solutions to anthropogenic climate change", "The effects of technological advancements on the environmental crisis", "The causes of environmental pollution at the individual and governmental level", "Ecosystem destruction and the disruptive effects of wars on the environment", "The socioeconomic effects of the energy transition and the shift from fossil fuels", "The causes of water scarcity and the food security crisis, preventive measures"],
        extra1Label: "Featured works",
        extra1Body: '<span class="art-label">Featured works</span><strong>"Earth Song" — Michael Jackson</strong> (official video)<br/><strong>"Ice Watch" — Olafur Eliasson</strong> · a temporary installation as a visual reminder of climate change\'s impact on the environment',
        extra2Label: "Workshop activity",
        extra2Body: '<span class="art-label">Workshop activity</span>A card-drawing game where each participant tries to earn the highest score; the events written on the cards relate to environmental problems.',
        rolesLabel: "Roles:",
        roles: '<span>Roles:</span> Greta Thunberg · Naomi Seibt · Nejla Işık · Sylvia Earle · Elon Musk · Stephen Hawking · Donella Meadows · James Lovelock · Rachel Carson · Donald Trump · Slavoj Žižek · Sam Altman · Napoleon (Animal Farm) · Victor Frankenstein · James Hansen · Olafur Eliasson · Vanessa Nakate · Patrick Albert Moore · Wangari Maathai · George Perkins Marsh',
      }),
    },
    {
      id: "ws-2", label: "Atölye 02 · Savaş & Göç", icon: "◇",
      fields: wsFields(2, {
        color: "amber", num: "02", tag: "jeopolitik",
        title: "Savaş &amp; Göç",
        hook: '"Sınırın öbür tarafında doğmuş olsaydım, bugün ben kim olurdum?"',
        intro: "Devletler arası kutuplaşmadan doğal kaynak rekabetine, dini-ideolojik-milliyetçi gerekçeli savaşlardan göçmen politikalarına ve nükleer caydırıcılığa kadar altı temel başlık atölyenin merkezinde. Tartışmaların yanı sıra Mavi Vatan, Hidropolitik ve Lityum gibi günümüz örnekleri üzerinden de ilerlenir.",
        agendaLabel: '<span>?</span> Gündem maddeleri:',
        agenda: ["Devletler arasındaki kutuplaşmanın devletler üzerindeki etkileri", "Doğal kaynakların kullanım şeklinin neden olduğu anlaşmazlıklar (Mavi Vatan, lityum, hidropolitik)", "Dini, ideolojik ve milliyetçi amaçlarla çıkarılan savaşlar", "Göçmen sayısının artmasının nedenleri ve geliştirilebilecek politikalar", "Nükleer silahların uluslararası politika ve güvenlik üzerine etkileri", "Gelişen teknolojilerin (siber savaş, yapay zekâ) devlet politikalarına etkisi"],
        extra1Label: "İncelenen eser",
        extra1Body: '<span class="art-label">İncelenen eser</span><strong>"Guernica" — Pablo Picasso (1937)</strong> · 26 Nisan 1937\'de Nazi Almanyası uçaklarının Guernica şehrini bombalamasını anlatan anıtsal tablo. Savaşın bireyler üzerindeki yıkıcı etkilerinin küresel sembolü.',
        extra2Label: "Atölye etkinliği",
        extra2Body: '<span class="art-label">Atölye etkinliği</span><strong>"Dünyayı Fethet"</strong> · katılımcılar gruplar halinde bir araya gelir ve güncel olaylar üzerine bilgi yarışmasında kıyasıya yarışır.',
        rolesLabel: "Roller:",
        roles: '<span>Roller:</span> II. Leopold · Francisco Franco · Charlie Chaplin · Janusz Korczak · Nelson Mandela · Mao Zedong · Taliban · Cengiz Han · Robert Oppenheimer · Sophie Scholl · Winston Churchill · Heinrich Himmler · Mahatma Gandhi · Indira Gandhi · Immanuel Kant · Edward Teller · Vladimir Lenin · Albert Einstein · George Orwell · Che Guevara',
      }),
    },
    {
      id: "ws-3", label: "Atölye 03 · Gelecek Kaygısı", icon: "◇",
      fields: wsFields(3, {
        color: "violet", num: "03", tag: "birey & toplum",
        title: "Gelecek Kaygısı",
        hook: '"Yapay zekâ işimi alacaksa, ben okumaya niye devam ediyorum?"',
        intro: "İşsizlik ve ekonomik kaygı, kapitalist ile sosyalist toplumlardaki farklı gelecek tasavvurları, yapay zekânın karar alma süreçlerine girişi, depresif eğilim artışı, küreselleşmenin yarattığı belirsizlik, tüketim kültürünün anlam arayışına etkisi ve modern dünyanın hız-verimlilik ideali — yedi başlık bireyin geleceğe bakışını farklı disiplinlerden inceler.",
        agendaLabel: '<span>?</span> Gündem maddeleri:',
        agenda: ["İşsizlik ve ekonomik kaygı (özellikle genç nüfus üzerinde)", "Kapitalist ve sosyalist toplumlarda gelecek kaygısı", "Yapay zekânın karar alma süreçlerinde artan rolü ve istihdama etkisi", "Toplumlarda umutsuzluk ve depresif eğilim artışı (sosyolojik &amp; psikolojik nedenler)", "Küreselleşmenin getirdiği belirsizlik ve gelecek kaygısı", "Tüketim kültürü, bireyin anlam arayışı ve ruhsal doyumsuzluk", "Modern dünyanın hız-verimlilik ideali ve insandaki etkileri"],
        extra1Label: "İncelenen eser",
        extra1Body: '<span class="art-label">İncelenen eser</span><strong>"Hayvan Çiftliği" — George Orwell</strong> · hayvanların ahır duvarındaki Yedi Emir\'in gizlice değiştirildiğini fark etmeleri sahnesinin yorumlanması.',
        extra2Label: "Atölye etkinliği",
        extra2Body: '<span class="art-label">Atölye etkinliği</span><strong>Satranç Etkinliği</strong> · klasik satranç kuralları + atölyeye özgü taktiksel kurallar. Roller "Beyaz" ve "Siyah" taraflara ayrılır; takımlar tahtadaki stratejik durumlara göre planlama yaparak hamlelerini oynar.',
        rolesLabel: "Roller:",
        roles: '<span>Roller:</span> Georg W. F. Hegel · René Descartes · Karl Marx · Friedrich Nietzsche · John Maynard Keynes · Émile Durkheim · Sigmund Freud · Albert Camus · Isaac Asimov · Rosa Luxemburg · Thomas Hobbes · Milton Friedman · Max Weber · Stephen Hawking · Carl Jung · Jean-Paul Sartre · Adam Smith · İsmail Cem İpekçi · Katniss Everdeen · Wall-E',
      }),
    },
    {
      id: "ws-4", label: "Atölye 04 · Toplumsal & Kültürel", icon: "◇",
      fields: wsFields(4, {
        color: "pink", num: "04", tag: "toplum",
        title: "Toplumsal &amp; Kültürel Sorunlar",
        hook: '"Yasa önünde eşitiz — peki masada?"',
        intro: "Toplumsal kutuplaşmadan ırk temelli ayrımcılığa, sosyal eşitsizliklerden kimlik çatışmalarına ve küresel insan hakları ihlallerine — atölye, bu beş ana eksen üzerinden hem sorunu hem de giderme yollarını tartışır. Eserler üzerinden temsil ve algı incelemesi, atölyenin önemli bir parçası.",
        agendaLabel: '<span>?</span> Gündem maddeleri:',
        agenda: ["Toplumsal kutuplaşmanın bireyler ve toplum üzerindeki etkileri", "Irk temelli ayrımcılığın yarattığı eşitsizlikleri bitirebilmenin yolları", "Sosyal alandaki eşitsizliklerin bireyler üzerindeki olumsuz sonuçları ve giderilmesine yönelik çözümler", "Toplumların yaşadığı kimlik çatışmalarının dinamikleri ve toplumsal bütünlüğe etkileri", "Küresel ölçekte insan haklarının ihlali ve bu ihlallerin toplum üzerindeki sonuçları"],
        extra1Label: "İncelenen eserler",
        extra1Body: '<span class="art-label">İncelenen eserler</span><strong>"Barbie" (2023) — Greta Gerwig</strong> · 2023 yapımlı filmin toplumsal cinsiyet rolleri ekseninde incelenmesi<br/><strong>"The Three Races or Equality Before the Law" — Francisco Laso</strong> · ressam Francisco Laso tarafından yapılmış tablonun yasa önünde eşitlik alegorisi olarak incelenmesi',
        extra2Label: "",
        extra2Body: "",
        rolesLabel: "Roller:",
        roles: '<span>Roller:</span> Benito Mussolini · Frida Kahlo · Friedrich Nietzsche · Immanuel Kant · Francisco Franco · Hannah Arendt · Ayetullah Humeyni · Jean-Jacques Rousseau · Pol Pot · John Stuart Mill · Emma Goldman · Jean-Paul Sartre · Simone de Beauvoir · Thomas More · Nelson Mandela · Malala Yousafzai · Che Guevara · Kim Jong-un · Karl Marx · Niccolò Machiavelli · Sigmund Freud',
      }),
    },
    {
      id: "ws-5", label: "Atölye 05 · Ekonomik Eşitsizlikler", icon: "◇",
      fields: wsFields(5, {
        color: "cyan", num: "05", tag: "ekonomi",
        title: "Ekonomik Eşitsizlikler",
        hook: '"Aynı dünyada yaşıyoruz ama aynı ekonomide yaşamıyoruz."',
        intro: "Ekonomik eşitsizliğin Gini katsayısıyla ölçülmesinden Thomas Piketty ve Daron Acemoğlu'nun kurumsal yaklaşımına; sömürgeciliğin Prebisch-Singer hipoteziyle açıklanan modern etkilerinden COVID-19 sürecindeki aşı erişim adaletsizliğine; ekonomik boykotlardan savaşların arkasındaki mali yaptırımlara — atölyenin beş ekseni eşitsizliği teorik ve tarihsel olarak inceler.",
        agendaLabel: '<span>?</span> Gündem maddeleri:',
        agenda: ["Ekonomik eşitsizlik ve toplum (gelir, servet ve tüketim eşitsizliği · Gini katsayısı · Rawls vs Acemoğlu)", "Gelişmiş ve gelişmekte olan ülkeler arasındaki fark — sömürgeciliğin modern etkileri", "Pandemi ve küresel sağlık eşitsizliği — sağlık yatırımları ve aşı erişimi", "Ekonomik boykotlar (Apartheid Güney Afrika örneği)", "Savaş ve ekonomik yaptırımlar — modern diplomasinin keskin araçları"],
        extra1Label: "İncelenen eserler",
        extra1Body: '<span class="art-label">İncelenen eserler</span><strong>"Parazit" (2019) — Bong Joon Ho</strong> · 1.51.00–1.55.30 doğum günü sahnesi ve 1.34.51 itibarıyla Kim ailesinin evini su basması — kast sistemi, sınıf farklılıkları ve hayatta kalma rekabeti<br/><strong>"The Bus" — Frida Kahlo</strong> · Meksika toplumundaki sınıf kopukluğunun tabloya yansıması',
        extra2Label: "Atölye uygulaması",
        extra2Body: '<span class="art-label">Atölye uygulaması</span><strong>Ekonomik Refah Merdiveni</strong> · katılımcılara rastgele kartlar dağıtılır (CEO, işçi, tek ebeveynli öğrenci, işsiz, köy öğretmeni vb). Kart sahipleri "ekonomik refah merdiveninde" nerede durduklarını sıralar; basamağın imkân ve kısıtları üzerine karşılıklı diyaloğa girerler.',
        rolesLabel: "Roller:",
        roles: '<span>Roller:</span> Frida Kahlo · Milton Friedman · Karl Marx · Adam Smith · John Maynard Keynes · Franklin D. Roosevelt · Hannah Arendt · Martin Luther King Jr. · Ayn Rand · Rosa Luxemburg · Che Guevara · Friedrich Nietzsche · Malala Yousafzai · George Orwell · Eleanor Roosevelt · Friedrich Hayek · Elon Musk · Daron Acemoğlu · Nelson Mandela · Yuval Noah Harari · Friedrich Engels',
      }),
    },
    {
      id: "info", label: "İyi Bilmek", icon: "◆",
      desc: "Pratik bilgi kartları: kıyafet kuralı, hazırlık, sertifika, ödül linki.",
      fields: [
        f("info.eyebrow", "Eyebrow", "text", "04 — pratik bilgi"),
        f("info.title",   "Başlık (HTML)", "html", 'İyi <em>bilmek.</em>'),
        f("info.desc",    "Açıklama (HTML)", "html",
          'Etkinlik öncesi ve sırasında sıkça merak edilenler. Daha fazla soru için <a href="mailto:derelidusuncehekatlonu@gmail.com" style="color:var(--accent);text-decoration:underline;">derelidusuncehekatlonu@gmail.com</a>.'),
        f("info.c1.icon",  "Kart 1 · ikon", "text", "⌒"),
        f("info.c1.title", "Kart 1 · başlık", "text", "Kıyafet kuralı yok"),
        f("info.c1.body",  "Kart 1 · içerik", "html",
          'Resmi bir dress code uygulamıyoruz. Katılımcıların yalnızca bir <em>okul etkinliğine uygun</em> şekilde, aşırıya kaçmadan giyinmeleri yeterlidir. Kendini iyi hissettiğin kıyafetle gel.'),
        f("info.c2.icon",  "Kart 2 · ikon", "text", "★"),
        f("info.c2.title", "Kart 2 · başlık", "text", "Ödülleri etkileyen faktörler"),
        f("info.c2.body",  "Kart 2 · içerik", "html",
          'Hekatlon Kurulu, kıyaslama yapmak için 12 maddelik bir <em>kriter listesi</em> kullanır. Her madde puana etki eder; bazıları katlamalı.'),
        f("info.c3.icon",  "Kart 3 · ikon", "text", "✎"),
        f("info.c3.title", "Kart 3 · başlık", "text", "Hazırlık"),
        f("info.c3.body",  "Kart 3 · içerik", "html",
          'Kabul mektubuyla birlikte size atölye <em>çalışma kağıdı</em> ve rolünüzün adı iletilir. Etkinliğe gelmeden önce kendi rolünüzü ve atölye gündem maddelerini araştırmanız beklenir.'),
        f("info.c4.icon",  "Kart 4 · ikon", "text", "◉"),
        f("info.c4.title", "Kart 4 · başlık", "text", "Sertifika"),
        f("info.c4.body",  "Kart 4 · içerik", "html",
          'Etkinliğe katılan her öğrenciye <em>katılım sertifikası</em> verilir. Sertifika için açılış ve kapanış seremonileri ile atölyenin tüm oturumlarına katılım şarttır.'),
      ],
    },
    {
      id: "awards", label: "Ödül Kriterleri", icon: "★",
      desc: "Ödülleri etkileyen pozitif (artılar) ve negatif (eksiler) faktörler.",
      fields: [
        f("awards.eyebrow", "Eyebrow", "text", "★ ödül kriterleri"),
        f("awards.title",   "Başlık", "text", "Ödülleri etkileyen 12 faktör."),
        f("awards.desc",    "Açıklama (HTML)", "html",
          'Hekatlon Kurulu, atölye ve katılımcı ödüllerini aşağıdaki maddeler üzerinden değerlendirir. Her madde puana etki eder; <strong>+++</strong> ile <strong>–––</strong> arasındaki ağırlık katlamalıdır.'),
        {
          key: "awards.positive", label: "Artılar", type: "items",
          itemFields: [
            { key: "weight", label: "Ağırlık", type: "select", options: ["1", "2", "3"], width: "narrow" },
            { key: "title",  label: "Madde",   type: "text", full: true },
            { key: "note",   label: "Not (italic, opsiyonel)", type: "text", full: true },
          ],
          defaultItem: { weight: "2", title: "", note: "" },
          default: [
            { weight: "3", title: "Gündem maddeleri hakkında yeterli miktarda konuşmak", note: "Olay çok konuşmak değil; doğru konuşup sonuç kağıdına yazabilmektir." },
            { weight: "3", title: "Atölye tıkandığında çok farklı bir konu açmak", note: "" },
            { weight: "2", title: "Rolüne uygun konuşmak", note: "" },
            { weight: "2", title: "Sonuç kağıdına destek olmak", note: "" },
            { weight: "2", title: "Klasikten uzak farklı argümanlara sahip olmak", note: "" },
            { weight: "1", title: "Kıyafet prosedürüne uymak", note: "" },
            { weight: "1", title: "Güzel bir diksiyonla kolay not alınabilir konuşmak", note: "" },
          ],
        },
        {
          key: "awards.negative", label: "Eksiler", type: "items",
          itemFields: [
            { key: "weight", label: "Ağırlık", type: "select", options: ["1", "2", "3"], width: "narrow" },
            { key: "title",  label: "Madde",   type: "text", full: true },
            { key: "note",   label: "Not (italic, opsiyonel)", type: "text", full: true },
          ],
          defaultItem: { weight: "1", title: "", note: "" },
          default: [
            { weight: "3", title: "AI kullanmak", note: "" },
            { weight: "1", title: "Argo, hakaret içeren konuşmalar yapmak", note: "" },
            { weight: "1", title: "Rol gereği dışında bir grubu/topluluğu hedef alan konuşmalar", note: "" },
            { weight: "1", title: "Oturumlara geç kalmak", note: "" },
            { weight: "1", title: "Rol görüş metnini atmamak ya da geç atmak", note: "" },
          ],
        },
      ],
    },
    {
      id: "program", label: "Program", icon: "◆",
      desc: "İki günlük etkinlik programı — gün başlıkları ve oturum saatleri.",
      fields: [
        f("program.eyebrow", "Eyebrow", "text", "05 — program"),
        f("program.title",   "Başlık (HTML)", "html", 'İki gün, <em>on oturum.</em>'),
        f("program.desc",    "Açıklama (HTML)", "html",
          'Her oturum 40–90 dakika sürer. Açılış ve kapanış seremonileri konferans salonunda; oturumlar atölyelerin kendi sınıflarında yapılır.'),
        f("program.day1Pill",    "1. gün etiketi (pill)", "text", "5 Mayıs · Salı"),
        f("program.day1Heading", "1. gün başlığı (HTML)", "html", "Açılış &amp; İlk 6 Oturum"),
        {
          key: "program.day1Sessions", label: "1. gün oturumları", type: "items",
          itemFields: [
            { key: "time",  label: "Saat", type: "text", width: "narrow" },
            { key: "title", label: "Başlık", type: "text", full: true },
            { key: "body",  label: "Açıklama", type: "textarea", full: true },
          ],
          defaultItem: { time: "", title: "", body: "" },
          default: [
            { time: "09:00", title: "Karşılama", body: "Yaka kartları, rol kartları, kayıt masası." },
            { time: "09:30", title: "Açılış Seremonisi", body: "Konferans salonu — proje ekibi açılış konuşmaları." },
            { time: "10:00", title: "1. Oturum — Tanışma & Hekatlon 101", body: "Atölye masalarında tanışma, kuralların anlatımı, rol dağıtımı." },
            { time: "11:10", title: "2. Oturum — Ortak Ürün Oluşturma", body: "Atölyenin ortak çözüm raporunun iskeleti çıkarılır." },
            { time: "12:00", title: "Öğle Arası", body: "Okul grubu konseri eşliğinde yemek." },
            { time: "13:00", title: "3. Oturum", body: "İlk gündem maddesi tartışılır — argümanlar masada." },
            { time: "14:20", title: "4. Oturum", body: "Eser analizi (Earth Song, Guernica, The Bus…) ve yorumlar." },
            { time: "15:20", title: "5. Oturum", body: "İkinci tur tartışma — karşı argümanlar, dilemma testleri." },
            { time: "16:30", title: "6. Oturum", body: "Aktivite saati: senaryo yönetimi / Duygu Grafiği / Refah Merdiveni." },
          ],
        },
        f("program.day2Pill",    "2. gün etiketi (pill)", "text", "6 Mayıs · Çarşamba"),
        f("program.day2Heading", "2. gün başlığı (HTML)", "html", "Sentez, Sonuç Kağıdı &amp; Kapanış"),
        {
          key: "program.day2Sessions", label: "2. gün oturumları", type: "items",
          itemFields: [
            { key: "time",  label: "Saat", type: "text", width: "narrow" },
            { key: "title", label: "Başlık", type: "text", full: true },
            { key: "body",  label: "Açıklama", type: "textarea", full: true },
          ],
          defaultItem: { time: "", title: "", body: "" },
          default: [
            { time: "09:30", title: "7. Oturum", body: "Önceki gün biriken fikirler özetlenir, çözüm yönü belirlenir." },
            { time: "10:50", title: "8. Oturum", body: "Sonuç kağıdı yazımı başlar — her madde için somut öneri." },
            { time: "12:00", title: "Öğle Arası", body: "Diğer atölyelerden katılımcılarla ağ kurma." },
            { time: "13:00", title: "9. Oturum", body: "Sanatsal/yaratıcı ürün oluşturma — maskeler, kolajlar, sergi." },
            { time: "14:10", title: "10. Oturum", body: "Sonuç kağıdının son hali — danışman değerlendirmesi." },
            { time: "15:15", title: "Kurul Kontrolü & Oryantasyon", body: "Hekatlon Kurulu sonuç kağıtlarını inceler." },
            { time: "15:35", title: "Kapanış Seremonisi", body: "Sertifika takdimi, ödüller, teşekkür konuşmaları." },
          ],
        },
      ],
    },
    {
      id: "team", label: "Ekip", icon: "◆",
      desc: "Ana ekip bölümü — danışman öğretmenler ve genel kurul.",
      fields: [
        f("team.eyebrow", "Eyebrow", "text", "06 — ekip"),
        f("team.title",   "Başlık (HTML)", "html", 'Proje <em>yürütme kurulu.</em>'),
        f("team.desc",    "Açıklama (HTML)", "html",
          'Dereli Düşünce Hekatlonu, Muammer Dereli Fen Lisesi\'nin üç danışman öğretmeni ve beş 11. sınıf öğrencisinin yürüttüğü bir gönüllülük projesi. Etkinlik Kocaeli İl ve İzmit İlçe Millî Eğitim Müdürlükleri tarafından desteklenmektedir.'),
        // Danışmanlar (3)
        f("team.t1.initials", "Danışman 1 · baş harf", "text", "MB"),
        f("team.t1.name",     "Danışman 1 · ad", "text", "Mehtap Baran"),
        f("team.t1.role",     "Danışman 1 · rol", "text", "Felsefe · Akademik Danışman"),
        f("team.t1.bio",      "Danışman 1 · bio", "html", "Projenin akademik rehberliğini ve onay süreçlerini yürütüyor. Atölye konularının felsefi temellerinden sorumlu."),
        f("team.t2.initials", "Danışman 2 · baş harf", "text", "TÇ"),
        f("team.t2.name",     "Danışman 2 · ad", "text", "Tuğba Çolak"),
        f("team.t2.role",     "Danışman 2 · rol", "text", "İngilizce · Akademik Danışman"),
        f("team.t2.bio",      "Danışman 2 · bio", "html", "Çevre &amp; İklim Krizi atölyesinin İngilizce yürütümünden ve katılımcı dil rehberliğinden sorumlu."),
        f("team.t3.initials", "Danışman 3 · baş harf", "text", "NT"),
        f("team.t3.name",     "Danışman 3 · ad", "text", "Neriman Tüfekçi"),
        f("team.t3.role",     "Danışman 3 · rol", "text", "Resim · Sanat Danışmanı"),
        f("team.t3.bio",      "Danışman 3 · bio", "html", "Atölyelerde incelenen sanat eserleri ve katılımcıların sanatsal çıktıları (maskeler, kolajlar, sergi) onun rehberliğinde."),
        // Genel Kurul (5)
        ...[1, 2, 3, 4, 5].flatMap(i => {
          const defs = [
            { initials: "EK", name: "Ece Karanlık" },
            { initials: "ZA", name: "Zeynep Eda Atalık" },
            { initials: "FA", name: "Fatma Nazlı Ay" },
            { initials: "İK", name: "İnci Kanbur" },
            { initials: "Mİ", name: "Muhammed Ali İnce" },
          ];
          return [
            f(`team.s${i}.initials`, `Genel Kurul ${i} · baş harf`, "text", defs[i - 1].initials),
            f(`team.s${i}.name`,     `Genel Kurul ${i} · ad`, "text", defs[i - 1].name),
            f(`team.s${i}.role`,     `Genel Kurul ${i} · rol`, "text", "11. Sınıf · Genel Kurul"),
            f(`team.s${i}.bio`,      `Genel Kurul ${i} · bio`, "html", "Muammer Dereli Fen Lisesi."),
          ];
        }),
      ],
    },
    {
      id: "archive-ws", label: "Arşiv · Atölye Kartları", icon: "◇",
      desc: "Edition 01 arşivindeki 5 atölye kartının özet metni ve liderleri.",
      fields: [
        ...[1, 2, 3, 4, 5].flatMap(i => {
          const defs = [
            { num: "01 · in english", title: "Environmental & Climate Crisis", desc: "Earth Song + Ice Watch · 7 agenda items · conducted in English.", leaders: "Defne Karaca · Esma Elif Duman · Defne Orcan", photo: "img/atolye-01-cevre.jpeg" },
            { num: "02 · jeopolitik", title: "Savaş & Göç", desc: 'Guernica · 6 gündem · "Dünyayı Fethet" bilgi yarışması.', leaders: "Serra Eygi Şener · Ahmet Artun Koç · İrem Ece Ocak", photo: "img/atolye-02-savas.jpeg" },
            { num: "03 · birey & toplum", title: "Gelecek Kaygısı", desc: "Hayvan Çiftliği (Orwell) · 7 gündem · Satranç Etkinliği.", leaders: "Nergis Talay · Ömer Zahid Başer · Fatma Ayça Karacakurt", photo: "img/atolye-03-gelecek.jpeg" },
            { num: "04 · toplum", title: "Toplumsal & Kültürel Sorunlar", desc: "F. Laso + Barbie (2023) · 5 gündem · adalet ve eşitlik tartışmaları.", leaders: "Mert Onur Şenol · Duru Yargıcı · Zeynep Parmak", photo: "img/atolye-04-kulturel.jpeg" },
            { num: "05 · ekonomi", title: "Ekonomik Eşitsizlikler", desc: "Parazit (2019) + The Bus (Frida Kahlo) · 5 gündem · Refah Merdiveni.", leaders: "Işıl Nil Güler · Utku Efe Alkan · Zümra Karahan", photo: "img/atolye-05-ekonomik.jpeg" },
          ];
          return [
            f(`arch.ws${i}.num`,     `Atölye ${i} · numara/etiket`, "text", defs[i - 1].num),
            f(`arch.ws${i}.title`,   `Atölye ${i} · başlık`, "html", defs[i - 1].title),
            f(`arch.ws${i}.desc`,    `Atölye ${i} · özet`, "html", defs[i - 1].desc),
            f(`arch.ws${i}.leaders`, `Atölye ${i} · liderler (· ile ayrılmış)`, "text", defs[i - 1].leaders),
            f(`arch.ws${i}.leadersLabel`, `Atölye ${i} · liderler etiketi`, "text", i === 1 ? "Workshop Leaders" : "Atölye Liderleri"),
            f(`arch.ws${i}.photo`,   `Atölye ${i} · fotoğraf`, "image-url", defs[i - 1].photo, "Bilgisayardan dosya yükle veya bir URL yapıştır"),
          ];
        }),
      ],
    },
    {
      id: "kareler-2026", label: "Kareler · 2026 Fotoğraflar", icon: "📷",
      desc: "Etkinlik arşivi fotoğraf grid'i. Varsayılan 10 placeholder. Daha fazla fotoğraf eklersen 10'arlı sayfalara bölünüp pagination çıkar. Az eklersen kalan slotlar placeholder kalır (en az kaç gösterileceği visitor index.html default'undan gelir).",
      fields: [
        {
          key: "kareler.2026.list",
          label: "Fotoğraflar (sırasıyla, boş bırakılabilir)",
          type: "items",
          itemFields: [
            { key: "photo", label: "Fotoğraf", type: "image-url", full: true },
          ],
          defaultItem: { photo: "" },
          default: [
            { photo: "" }, { photo: "" }, { photo: "" }, { photo: "" }, { photo: "" },
            { photo: "" }, { photo: "" }, { photo: "" }, { photo: "" }, { photo: "" },
          ],
          hint: "↑ Yükle ile dosyadan resim ekle, ya da URL yapıştır. + Yeni öğe ekle ile slot ekle, ✕ ile sil. Sıralamayı ↑↓ ile değiştir.",
        },
      ],
    },
    {
      id: "results", label: "Sonuçlar", icon: "📊",
      desc: "Atölye sonuç kağıtları (PDF veya görsel). Her atölye için sınırsız dosya yükleyebilirsin. Public sitedeki 'Sonuçlar' bölümünde gösterilir.",
      fields: [
        f("results.eyebrow", "Üst etiket", "text", "08 — sonuçlar"),
        f("results.title",   "Başlık (HTML)", "html", "Atölye <em>sonuç</em> kağıtları."),
        f("results.desc",    "Açıklama (HTML)", "html",
          "Etkinlik sonunda her atölyenin tartışmalardan ürettiği sonuç raporları, çıktıları ve görselleri burada toplanır."),
        ...[
          { i: 1, def: "Atölye 01 · Çevre/İklim (EN)" },
          { i: 2, def: "Atölye 02 · Savaş & Göç" },
          { i: 3, def: "Atölye 03 · Gelecek Kaygısı" },
          { i: 4, def: "Atölye 04 · Toplumsal & Kültürel" },
          { i: 5, def: "Atölye 05 · Ekonomik Eşitsizlikler" },
        ].flatMap(({ i, def }) => [
          f(`results.ws${i}.heading`, `Atölye ${i} · başlık`, "text", def),
          {
            key: `results.ws${i}.files`,
            label: `Atölye ${i} · sonuç kağıtları`,
            type: "items",
            itemFields: [
              { key: "file",    label: "Dosya (PDF veya görsel)", type: "file-url", full: true },
              { key: "name",    label: "Görünen ad", type: "text" },
              { key: "caption", label: "Açıklama (opsiyonel)", type: "text" },
            ],
            defaultItem: { file: "", name: "", caption: "" },
            default: [],
            hint: "↑ Yükle ile PDF veya görsel ekle (max 15MB). Görünen ad boşsa dosya adı kullanılır. ↑↓ ile sırala, ✕ ile sil.",
          },
        ]),
      ],
    },
    {
      id: "cta", label: "CTA / İletişim", icon: "◆",
      desc: "Sayfanın altındaki büyük çağrı kutusu (kayıt kapandı mesajı).",
      fields: [
        f("cta.badge",  "Üst rozet", "text", "başvurular kapandı"),
        f("cta.title",  "Başlık (HTML)", "html", "Bu yılın koltukları doldu."),
        f("cta.body",   "İçerik (HTML)", "html",
          "Dereli Düşünce Hekatlonu '26 başvuru süreci tamamlanmıştır. Seçilen katılımcılara e-posta yoluyla atölyeleri ve rolleri bildirilmiştir. Bir sonraki edisyondan haberdar olmak istersen bize aşağıdaki kanallardan ulaşabilirsin."),
        f("cta.meta1",  "Meta 1 (örn 📍 lokasyon)", "text", "📍 Muammer Dereli Fen Lisesi · İzmit / Kocaeli"),
        f("cta.meta2",  "Meta 2 (örn 📅 tarih)",    "text", "📅 5–6 Mayıs 2026"),
        f("cta.meta3",  "Meta 3 (örn 💬 iletişim)", "text", "💬 derelidusuncehekatlonu@gmail.com"),
      ],
    },
    {
      id: "partners", label: "Paydaşlar", icon: "◇",
      fields: [
        f("partners.label", "Etiket", "text", "Proje Paydaşları"),
        f("partners.p1",    "Paydaş 1", "text", "Kocaeli İl Millî Eğitim Müdürlüğü"),
        f("partners.p2",    "Paydaş 2", "text", "İzmit İlçe Millî Eğitim Müdürlüğü"),
        f("partners.p3",    "Paydaş 3", "text", "Muammer Dereli Fen Lisesi Müdürlüğü"),
      ],
    },
    {
      id: "footer", label: "Footer", icon: "◇",
      fields: [
        f("footer.tag",     "Tag (logo altı)", "html", "Muammer Dereli Fen Lisesi'nden büyüyen bir düşünce alanı."),
        f("footer.bottom1", "Alt satır 1", "text", "© 2026 Dereli Düşünce Hekatlonu · Muammer Dereli Fen Lisesi"),
        f("footer.bottom2", "Alt satır 2", "text", "KİM NE DER? — Bir grup liselinin gönüllü çalışmasıdır."),
      ],
    },
  ];

  /* ────────── SIDEBAR ────────── */
  function renderSidebar() {
    const sb = $("#sidebar");
    let html = '<span class="sb-divider">bölümler</span>';
    SCHEMA.forEach((sec, idx) => {
      const count = countModified(sec);
      html += `
        <button class="sb-section" data-section="${sec.id}">
          <span class="sb-icon">${sec.icon || "◇"}</span>
          <span class="sb-label">${escHtml(sec.label)}</span>
          ${count > 0 ? `<span class="sb-count">${count}</span>` : ""}
        </button>`;
      // group divider before workshops
      if (sec.id === "goals") html += '<span class="sb-divider">atölyeler</span>';
      if (sec.id === "ws-5")  html += '<span class="sb-divider">diğer</span>';
    });
    sb.innerHTML = html;
    $$(".sb-section", sb).forEach(btn => {
      btn.addEventListener("click", () => selectSection(btn.dataset.section));
    });
  }

  function countModified(section) {
    let n = 0;
    section.fields.forEach(f => {
      if (edits[f.key] !== undefined) n++;
    });
    return n;
  }

  /* ────────── EDITOR / FIELDS ────────── */
  let currentSection = null;

  function selectSection(id) {
    const sec = SCHEMA.find(s => s.id === id);
    if (!sec) return;
    currentSection = sec;

    $$(".sb-section").forEach(b => b.classList.toggle("active", b.dataset.section === id));
    $("#section-eyebrow").textContent = sec.icon ? sec.icon + "  bölüm" : "bölüm";
    $("#section-title").textContent = sec.label;
    $("#section-hint").textContent = sec.desc || "Aşağıdaki alanları düzenleyebilirsin. Tüm değişiklikler otomatik kaydedilir.";

    renderFields(sec.fields);
  }

  function renderFields(fields) {
    const body = $("#form-body");
    body.innerHTML = "";
    fields.forEach(field => {
      body.appendChild(buildField(field));
    });
  }

  function buildField(field) {
    const wrap = document.createElement("div");
    wrap.className = "field" + (edits[field.key] !== undefined ? " modified" : "");
    wrap.dataset.key = field.key;

    if (field.type === "items") {
      return buildItemsField(field);
    }

    const head = document.createElement("div");
    head.className = "field-head";
    head.innerHTML = `
      <div style="display:flex; align-items:baseline; gap:10px;">
        <label>${escHtml(field.label)}</label>
        <span class="field-key">${escHtml(field.key)}</span>
      </div>
      <button class="field-reset" type="button" title="Bu alanı varsayılana döndür">↺ varsayılan</button>
    `;
    wrap.appendChild(head);

    const value = edits[field.key] !== undefined ? edits[field.key] : field.default;

    let input;
    if (field.type === "select") {
      input = document.createElement("select");
      (field.options || []).forEach(opt => {
        const o = document.createElement("option");
        o.value = opt;
        o.textContent = opt;
        if (String(value) === String(opt)) o.selected = true;
        input.appendChild(o);
      });
    } else if (field.type === "textarea") {
      input = document.createElement("textarea");
      input.rows = 4;
      input.value = value || "";
    } else if (field.type === "html") {
      input = document.createElement("textarea");
      input.rows = 5;
      input.classList.add("html-input");
      input.value = value || "";
    } else if (field.type === "image-url") {
      // Wrapper holds: text input + upload button + thumbnail preview
      const imgWrap = document.createElement("div");
      imgWrap.className = "image-url-wrap";
      imgWrap.style.cssText = "display:flex;flex-direction:column;gap:8px;";

      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;align-items:center;";

      input = document.createElement("input");
      input.type = "text";
      input.value = value || "";
      input.placeholder = "img/dosya.jpg veya https://… — ya da Yükle butonu kullan";
      input.style.cssText = "flex:1;";

      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "image/jpeg,image/png,image/webp,image/gif";
      fileInput.style.display = "none";

      const uploadBtn = document.createElement("button");
      uploadBtn.type = "button";
      uploadBtn.className = "btn btn-sm";
      uploadBtn.textContent = "↑ Yükle";
      uploadBtn.title = "Bilgisayardan resim seç (max 5MB, jpg/png/webp/gif)";
      uploadBtn.addEventListener("click", () => fileInput.click());

      const status = document.createElement("span");
      status.style.cssText = "font-size:12px;color:#888;";

      const thumb = document.createElement("img");
      thumb.style.cssText = "max-width:200px;max-height:120px;border-radius:6px;border:1px solid #2a2a2a;display:none;";
      function updateThumb(src) {
        if (!src) { thumb.style.display = "none"; return; }
        thumb.src = src.startsWith("http") || src.startsWith("/") ? src : "/" + src;
        thumb.onload = () => { thumb.style.display = "block"; };
        thumb.onerror = () => { thumb.style.display = "none"; };
      }
      updateThumb(value);

      fileInput.addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
          status.textContent = "Dosya 5MB'dan büyük";
          status.style.color = "#e44";
          return;
        }
        status.textContent = "Yükleniyor… (" + Math.round(file.size / 1024) + "KB)";
        status.style.color = "#888";
        try {
          const fd = new FormData();
          fd.append("file", file);
          const res = await fetch("/api/upload", { method: "POST", body: fd });
          if (res.status === 401) {
            status.textContent = "Yetki yok (oturum yenile)";
            status.style.color = "#e44";
            return;
          }
          if (res.status === 413) {
            status.textContent = "Dosya çok büyük";
            status.style.color = "#e44";
            return;
          }
          if (!res.ok) {
            const err = await res.text().catch(() => "");
            status.textContent = "Hata: " + res.status + " " + err.slice(0, 60);
            status.style.color = "#e44";
            return;
          }
          const data = await res.json();
          input.value = data.url;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          status.textContent = "✓ yüklendi (" + Math.round(data.bytes / 1024) + "KB)";
          status.style.color = "#5c5";
          updateThumb(data.url);
        } catch (err) {
          status.textContent = "Bağlantı hatası: " + err.message;
          status.style.color = "#e44";
        } finally {
          fileInput.value = "";
        }
      });

      input.addEventListener("input", () => updateThumb(input.value));

      row.appendChild(input);
      row.appendChild(uploadBtn);
      row.appendChild(fileInput);
      row.appendChild(status);
      imgWrap.appendChild(row);
      imgWrap.appendChild(thumb);
      wrap.appendChild(imgWrap);

      // events
      const onChange = () => {
        const v = input.value;
        const sameDefault = String(v) === String(field.default ?? "");
        if (sameDefault) {
          delete edits[field.key];
          wrap.classList.remove("modified");
        } else {
          edits[field.key] = v;
          wrap.classList.add("modified");
        }
        saveState();
        updateSidebarCount();
      };
      input.addEventListener("input", onChange);
      input.addEventListener("change", onChange);

      if (field.hint) {
        const hint = document.createElement("div");
        hint.className = "field-hint";
        hint.textContent = field.hint;
        wrap.appendChild(hint);
      }

      head.querySelector(".field-reset").addEventListener("click", (e) => {
        e.preventDefault();
        delete edits[field.key];
        wrap.classList.remove("modified");
        input.value = field.default || "";
        updateThumb(field.default || "");
        status.textContent = "";
        saveState();
        updateSidebarCount();
      });

      return wrap;
    } else if (field.type === "list") {
      input = document.createElement("textarea");
      input.rows = Math.max(4, Math.min(14, (Array.isArray(value) ? value.length : 4) + 1));
      input.classList.add("list-input");
      input.value = (Array.isArray(value) ? value : (value || "").split("\n")).join("\n");
    } else {
      input = document.createElement("input");
      input.type = "text";
      input.value = value || "";
    }
    if (field.placeholder) input.placeholder = field.placeholder;
    wrap.appendChild(input);

    if (field.hint) {
      const hint = document.createElement("div");
      hint.className = "field-hint";
      hint.textContent = field.hint;
      wrap.appendChild(hint);
    }

    // events
    const onChange = () => {
      let v = input.value;
      if (field.type === "list") {
        v = v.split("\n").map(s => s.trim()).filter(Boolean);
      }
      // If equal to default, treat as cleared
      const sameDefault =
        (field.type === "list"
          ? JSON.stringify(v) === JSON.stringify(field.default || [])
          : String(v) === String(field.default ?? ""));
      if (sameDefault) {
        delete edits[field.key];
        wrap.classList.remove("modified");
      } else {
        edits[field.key] = v;
        wrap.classList.add("modified");
      }
      saveState();
      updateSidebarCount();
    };
    input.addEventListener("input", onChange);
    input.addEventListener("change", onChange);

    // Countdown date changes require a hard iframe reload (script.js caches dates)
    if (field.key.startsWith("countdown.")) {
      input.addEventListener("input", () => {
        clearTimeout(window.__cdReload);
        window.__cdReload = setTimeout(() => {
          const f = $("#preview-frame");
          if (f) f.src = f.src;
        }, 700);
      });
    }

    head.querySelector(".field-reset").addEventListener("click", (e) => {
      e.preventDefault();
      delete edits[field.key];
      wrap.classList.remove("modified");
      if (field.type === "list") {
        input.value = (field.default || []).join("\n");
      } else {
        input.value = field.default || "";
      }
      saveState();
      updateSidebarCount();
    });

    return wrap;
  }

  // File URL sub-input for items lists — text + upload + thumb (image) or icon (PDF)
  // Accepts PDF + JPEG/PNG/WebP/GIF; max 15MB.
  function buildFileUrlSubInput(item, sub, commit) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;gap:6px;";

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:6px;align-items:center;";

    const input = document.createElement("input");
    input.type = "text";
    input.dataset.sub = sub.key;
    input.value = item[sub.key] || "";
    input.placeholder = "URL veya ↑ Yükle (PDF/görsel)";
    input.style.flex = "1";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "application/pdf,image/jpeg,image/png,image/webp,image/gif";
    fileInput.style.display = "none";

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "btn btn-sm";
    uploadBtn.textContent = "↑ Yükle";
    uploadBtn.title = "Bilgisayardan PDF veya görsel seç (max 15MB)";
    uploadBtn.style.cssText = "white-space:nowrap;";
    uploadBtn.addEventListener("click", () => fileInput.click());

    const status = document.createElement("span");
    status.style.cssText = "font-size:11px;color:#888;min-width:40px;";

    const preview = document.createElement("div");
    preview.style.cssText = "display:none;align-self:flex-start;";
    function isPdf(url) { return /\.pdf(\?|$)/i.test(url); }
    function updatePreview(src) {
      if (!src) { preview.style.display = "none"; preview.innerHTML = ""; return; }
      const safeSrc = src.startsWith("http") || src.startsWith("/") ? src : "/" + src;
      if (isPdf(src)) {
        preview.style.display = "inline-flex";
        preview.style.cssText += "padding:6px 10px;border:1px solid #2a2a2a;border-radius:6px;align-items:center;gap:8px;background:#0c0c0c;";
        const fname = (src.split("/").pop() || "dosya.pdf");
        preview.innerHTML = '<span style="font-size:18px;">📄</span><a href="' + safeSrc.replace(/"/g, "&quot;") + '" target="_blank" rel="noopener" style="color:#bfff5e;text-decoration:none;font-size:12px;">' + fname.replace(/[<>]/g, "") + '</a>';
      } else {
        preview.style.cssText = "display:block;align-self:flex-start;";
        const img = document.createElement("img");
        img.src = safeSrc;
        img.style.cssText = "max-width:160px;max-height:90px;border-radius:6px;border:1px solid #2a2a2a;";
        img.onload = () => { preview.style.display = "block"; };
        img.onerror = () => { preview.style.display = "none"; };
        preview.innerHTML = "";
        preview.appendChild(img);
      }
    }
    updatePreview(input.value);

    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 15 * 1024 * 1024) {
        status.textContent = "15MB+";
        status.style.color = "#e44";
        return;
      }
      status.textContent = "yükleniyor…";
      status.style.color = "#888";
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/upload", { method: "POST", body: fd });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          status.textContent = "hata " + res.status;
          status.style.color = "#e44";
          if (res.status === 401) status.textContent = "yetki yok";
          if (res.status === 413) status.textContent = "çok büyük";
          if (res.status === 400) status.textContent = "tip uygunsuz";
          console.warn("upload failed:", res.status, errText);
          return;
        }
        const data = await res.json();
        input.value = data.url;
        item[sub.key] = data.url;
        // Auto-populate name if blank, from filename
        if (!item.name) {
          const fnameOnly = (data.url.split("/").pop() || "").replace(/^\d+-[a-f0-9]+-/, "").replace(/\.[a-z0-9]+$/i, "").replace(/-/g, " ");
          item.name = fnameOnly;
          // Also reflect in DOM
          const nameInput = wrap.closest(".item-card") && wrap.closest(".item-card").querySelector('[data-sub="name"]');
          if (nameInput) nameInput.value = item.name;
        }
        updatePreview(data.url);
        status.textContent = "✓";
        status.style.color = "#5c5";
        commit();
      } catch (err) {
        status.textContent = "ağ hatası";
        status.style.color = "#e44";
      } finally {
        fileInput.value = "";
      }
    });

    input.addEventListener("input", () => {
      item[sub.key] = input.value;
      updatePreview(input.value);
      commit();
    });

    row.appendChild(input);
    row.appendChild(uploadBtn);
    row.appendChild(fileInput);
    row.appendChild(status);
    wrap.appendChild(row);
    wrap.appendChild(preview);
    return wrap;
  }

  // Image URL sub-input for items lists — text + upload + thumbnail
  function buildImageUrlSubInput(item, sub, commit) {
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;gap:6px;";

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:6px;align-items:center;";

    const input = document.createElement("input");
    input.type = "text";
    input.dataset.sub = sub.key;
    input.value = item[sub.key] || "";
    input.placeholder = "URL veya ↑ Yükle";
    input.style.flex = "1";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/jpeg,image/png,image/webp,image/gif";
    fileInput.style.display = "none";

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "btn btn-sm";
    uploadBtn.textContent = "↑ Yükle";
    uploadBtn.title = "Bilgisayardan resim seç (max 5MB)";
    uploadBtn.style.cssText = "white-space:nowrap;";
    uploadBtn.addEventListener("click", () => fileInput.click());

    const status = document.createElement("span");
    status.style.cssText = "font-size:11px;color:#888;min-width:40px;";

    const thumb = document.createElement("img");
    thumb.style.cssText = "max-width:160px;max-height:90px;border-radius:6px;border:1px solid #2a2a2a;display:none;align-self:flex-start;";
    function updateThumb(src) {
      if (!src) { thumb.style.display = "none"; return; }
      thumb.src = src.startsWith("http") || src.startsWith("/") ? src : "/" + src;
      thumb.onload = () => { thumb.style.display = "block"; };
      thumb.onerror = () => { thumb.style.display = "none"; };
    }
    updateThumb(input.value);

    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        status.textContent = "5MB+";
        status.style.color = "#e44";
        return;
      }
      status.textContent = "yükleniyor…";
      status.style.color = "#888";
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/upload", { method: "POST", body: fd });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          status.textContent = "hata " + res.status;
          status.style.color = "#e44";
          if (res.status === 401) status.textContent = "yetki yok";
          if (res.status === 413) status.textContent = "çok büyük";
          console.warn("upload failed:", res.status, errText);
          return;
        }
        const data = await res.json();
        input.value = data.url;
        item[sub.key] = data.url;
        updateThumb(data.url);
        status.textContent = "✓";
        status.style.color = "#5c5";
        commit();
      } catch (err) {
        status.textContent = "ağ hatası";
        status.style.color = "#e44";
      } finally {
        fileInput.value = "";
      }
    });

    input.addEventListener("input", () => {
      item[sub.key] = input.value;
      updateThumb(input.value);
      commit();
    });

    row.appendChild(input);
    row.appendChild(uploadBtn);
    row.appendChild(fileInput);
    row.appendChild(status);
    wrap.appendChild(row);
    wrap.appendChild(thumb);
    return wrap;
  }

  function buildItemsField(field) {
    const wrap = document.createElement("div");
    wrap.className = "field" + (edits[field.key] !== undefined ? " modified" : "");
    wrap.dataset.key = field.key;

    const head = document.createElement("div");
    head.className = "field-head";
    head.innerHTML = `
      <div style="display:flex; align-items:baseline; gap:10px;">
        <label>${escHtml(field.label)}</label>
        <span class="field-key">${escHtml(field.key)}</span>
      </div>
      <button class="field-reset" type="button" title="Listeyi varsayılana döndür">↺ varsayılan</button>
    `;
    wrap.appendChild(head);

    const items = edits[field.key] !== undefined
      ? edits[field.key]
      : JSON.parse(JSON.stringify(field.default || []));

    const list = document.createElement("div");
    list.className = "items-wrap";
    wrap.appendChild(list);

    function renderList() {
      list.innerHTML = "";
      items.forEach((item, idx) => {
        const card = document.createElement("div");
        card.className = "item-card";
        const headRow = document.createElement("div");
        headRow.className = "item-head";
        headRow.innerHTML = `
          <span class="item-num">#${String(idx + 1).padStart(2, "0")}</span>
          <div class="item-actions">
            <button class="item-btn" data-act="up" ${idx === 0 ? "disabled" : ""} title="Yukarı taşı">↑</button>
            <button class="item-btn" data-act="down" ${idx === items.length - 1 ? "disabled" : ""} title="Aşağı taşı">↓</button>
            <button class="item-btn danger" data-act="del" title="Sil">✕</button>
          </div>
        `;
        card.appendChild(headRow);

        const grid = document.createElement("div");
        grid.className = "item-grid";
        field.itemFields.forEach(sub => {
          const cell = document.createElement("div");
          cell.className = "field-mini" + (sub.full ? " full" : "");
          if (sub.type === "image-url") {
            const labelEl = document.createElement("label");
            labelEl.textContent = sub.label;
            cell.appendChild(labelEl);
            cell.appendChild(buildImageUrlSubInput(item, sub, commit));
            grid.appendChild(cell);
            return;
          }
          if (sub.type === "file-url") {
            const labelEl = document.createElement("label");
            labelEl.textContent = sub.label;
            cell.appendChild(labelEl);
            cell.appendChild(buildFileUrlSubInput(item, sub, commit));
            grid.appendChild(cell);
            return;
          }
          let inputHtml;
          if (sub.type === "select") {
            inputHtml = `<select data-sub="${sub.key}">${
              (sub.options || []).map(o => `<option value="${escHtml(o)}" ${String(item[sub.key]) === String(o) ? "selected" : ""}>${escHtml(o)}</option>`).join("")
            }</select>`;
          } else if (sub.type === "textarea") {
            inputHtml = `<textarea data-sub="${sub.key}">${escHtml(item[sub.key] || "")}</textarea>`;
          } else {
            inputHtml = `<input type="text" data-sub="${sub.key}" value="${escHtml(item[sub.key] || "")}" />`;
          }
          cell.innerHTML = `<label>${escHtml(sub.label)}</label>${inputHtml}`;
          grid.appendChild(cell);
        });
        card.appendChild(grid);
        list.appendChild(card);

        // events
        headRow.querySelectorAll(".item-btn").forEach(btn => {
          btn.addEventListener("click", () => {
            const act = btn.dataset.act;
            if (act === "up" && idx > 0) {
              [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]];
            } else if (act === "down" && idx < items.length - 1) {
              [items[idx], items[idx + 1]] = [items[idx + 1], items[idx]];
            } else if (act === "del") {
              items.splice(idx, 1);
            } else return;
            commit();
            renderList();
          });
        });
        grid.querySelectorAll("[data-sub]").forEach(inp => {
          inp.addEventListener("input", () => {
            item[inp.dataset.sub] = inp.value;
            commit();
          });
        });
      });

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "add-item-btn";
      addBtn.textContent = "＋ Yeni öğe ekle";
      addBtn.addEventListener("click", () => {
        items.push(JSON.parse(JSON.stringify(field.defaultItem || {})));
        commit();
        renderList();
      });
      list.appendChild(addBtn);
    }

    function commit() {
      // Compare to default
      if (JSON.stringify(items) === JSON.stringify(field.default || [])) {
        delete edits[field.key];
        wrap.classList.remove("modified");
      } else {
        edits[field.key] = JSON.parse(JSON.stringify(items));
        wrap.classList.add("modified");
      }
      saveState();
      updateSidebarCount();
    }

    head.querySelector(".field-reset").addEventListener("click", (e) => {
      e.preventDefault();
      delete edits[field.key];
      wrap.classList.remove("modified");
      const fresh = JSON.parse(JSON.stringify(field.default || []));
      items.length = 0;
      fresh.forEach(o => items.push(o));
      saveState();
      renderList();
      updateSidebarCount();
    });

    renderList();
    return wrap;
  }

  function updateSidebarCount() {
    SCHEMA.forEach(sec => {
      const btn = $(`.sb-section[data-section="${sec.id}"]`);
      if (!btn) return;
      const c = countModified(sec);
      let badge = btn.querySelector(".sb-count");
      if (c === 0) {
        if (badge) badge.remove();
      } else {
        if (!badge) {
          badge = document.createElement("span");
          badge.className = "sb-count";
          btn.appendChild(badge);
        }
        badge.textContent = c;
      }
    });
  }

  /* ────────── PREVIEW ────────── */
  function refreshPreview() {
    const iframe = $("#preview-frame");
    if (!iframe || !iframe.contentWindow) return;
    try {
      if (iframe.contentWindow.__hekApplyEdits) {
        iframe.contentWindow.__hekApplyEdits();
      } else {
        // not loaded yet — wait and try again
        iframe.addEventListener("load", () => iframe.contentWindow.__hekApplyEdits && iframe.contentWindow.__hekApplyEdits(), { once: true });
      }
    } catch (e) {
      console.warn("[admin] preview refresh failed", e);
    }
  }

  /* ────────── SAVE STATUS ────────── */
  let saveTimer;
  function flashSaving() {
    const el = $("#save-status");
    el.classList.remove("saved");
    el.classList.add("saving");
    el.querySelector(".save-text").textContent = "kaydediliyor…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      el.classList.remove("saving");
      el.classList.add("saved");
      el.querySelector(".save-text").textContent = "kaydedildi";
    }, 350);
  }

  /* ────────── TOAST ────────── */
  function toast(msg, kind = "") {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast show" + (kind ? " " + kind : "");
    clearTimeout(t._t);
    t._t = setTimeout(() => { t.className = "toast"; }, 2400);
  }

  /* ────────── EXPORT / IMPORT / RESET ────────── */
  $("#btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(edits, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dereli-hekatlon-edits-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("JSON dışa aktarıldı", "success");
  });

  $("#file-import").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (typeof data !== "object" || Array.isArray(data) || data === null) throw new Error("invalid");
        edits = data;
        localStorage.setItem(STORE_KEY, JSON.stringify(edits));
        refreshPreview();
        if (currentSection) renderFields(currentSection.fields);
        renderSidebar();
        toast("JSON içe aktarıldı, yayınlanıyor…", "success");
        syncToServer();
      } catch (err) {
        toast("Geçersiz JSON dosyası", "error");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  $("#btn-reset").addEventListener("click", () => {
    if (!confirm("Tüm değişiklikleri sıfırlamak ve varsayılana dönmek istediğine emin misin? Bu işlem CANLI siteyi de sıfırlar ve geri alınamaz.")) return;
    edits = {};
    localStorage.removeItem(STORE_KEY);
    if (currentSection) renderFields(currentSection.fields);
    renderSidebar();
    refreshPreview();
    toast("Sıfırlandı, yayınlanıyor…");
    syncToServer();
  });

  $("#btn-refresh").addEventListener("click", () => {
    const f = $("#preview-frame");
    f.src = f.src;  // hard reload
  });

  $("#btn-toggle-preview").addEventListener("click", () => {
    const p = $("#preview-pane");
    p.classList.toggle("collapsed");
    const main = $(".main");
    if (p.classList.contains("collapsed")) {
      main.style.gridTemplateColumns = "240px 1fr";
    } else {
      main.style.gridTemplateColumns = "240px 1fr 1fr";
    }
  });

  /* ────────── INIT ────────── */
  renderSidebar();
  selectSection(SCHEMA[0].id);

  // initial preview (after iframe loads)
  $("#preview-frame").addEventListener("load", () => {
    refreshPreview();
  });

  // Cross-tab sync (if user opens admin in two tabs)
  window.addEventListener("storage", (e) => {
    if (e.key === STORE_KEY) {
      try { edits = JSON.parse(e.newValue || "{}"); }
      catch (_) { edits = {}; }
      if (currentSection) renderFields(currentSection.fields);
      renderSidebar();
      refreshPreview();
    }
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      saveState();
      toast("Kaydedildi (otomatik zaten yapılıyor)", "success");
    }
  });
})();
