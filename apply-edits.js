/* apply-edits.js — runs on index.html, applies localStorage overrides */
(function () {
  "use strict";

  const STORE_KEY = "hekatlonEdits";

  function getEdits() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    } catch (e) {
      console.warn("[apply-edits] parse error", e);
      return {};
    }
  }

  // Synchronous: set countdown overrides BEFORE script.js initializes
  (function preInit() {
    const edits = getEdits();
    if (edits["countdown.startDate"]) window.__hekStart = edits["countdown.startDate"];
    if (edits["countdown.endDate"])   window.__hekEnd   = edits["countdown.endDate"];
  })();

  /**
   * Replace the trailing text content of an element while preserving leading
   * child elements (e.g. <span class="dot">). The "after-icon" pattern.
   */
  function setTextAfterIcon(el, value) {
    if (!el) return;
    // Find the last text node (excluding empty whitespace)
    const nodes = Array.from(el.childNodes);
    let textNode = null;
    for (let i = nodes.length - 1; i >= 0; i--) {
      if (nodes[i].nodeType === Node.TEXT_NODE && nodes[i].textContent.trim()) {
        textNode = nodes[i];
        break;
      }
    }
    if (textNode) {
      textNode.textContent = " " + value;
    } else {
      // append a text node
      el.appendChild(document.createTextNode(" " + value));
    }
  }

  function setText(el, value) {
    if (!el) return;
    el.textContent = value;
  }

  function setHTML(el, value) {
    if (!el) return;
    el.innerHTML = value;
  }

  function setAttr(el, attr, value) {
    if (!el) return;
    if (value === null || value === undefined) el.removeAttribute(attr);
    else el.setAttribute(attr, value);
  }

  function setList(el, value) {
    if (!el) return;
    // value is array of strings (or HTML strings) → produce <li>
    const items = Array.isArray(value)
      ? value
      : String(value).split("\n").map(s => s.trim()).filter(Boolean);
    el.innerHTML = items.map(it => `<li>${it}</li>`).join("");
  }

  /**
   * Replace innerHTML of element with a sequence of items based on a template.
   * value is an array; tplFn receives item and returns html string.
   */
  function setItems(el, value, tplFn) {
    if (!el) return;
    if (!Array.isArray(value)) return;
    el.innerHTML = value.map(tplFn).join("");
  }

  function applyOne(action, edits) {
    const { type, selector } = action;
    const value = edits[action.key];
    if (value === undefined || value === null) return;
    const el = document.querySelector(selector);
    if (!el) {
      // console.warn("[apply-edits] missing", selector, "for", action.key);
      return;
    }
    switch (type) {
      case "text":
        setText(el, value);
        break;
      case "text-after-icon":
        setTextAfterIcon(el, value);
        break;
      case "html":
        setHTML(el, value);
        break;
      case "list":
        setList(el, value);
        break;
      case "items":
        setItems(el, value, action.template);
        break;
      default:
        if (type && type.startsWith("attr:")) {
          setAttr(el, type.slice(5), value);
        }
    }
  }

  /* ────────── action map (mirror of admin SCHEMA) ────────── */
  function buildActions() {
    return [
      // META
      { key: "meta.title",       type: "text",  selector: "title" },

      // NAV
      { key: "nav.logo.prefix",  type: "text",  selector: ".nav .nav-logo > span:first-of-type" /* not used */ },

      // HERO
      { key: "hero.edition",      type: "text-after-icon", selector: ".hero-edition" },
      { key: "hero.status",       type: "text-after-icon", selector: ".hero-status" },
      { key: "hero.tag",          type: "text-after-icon", selector: ".hero-tag" },
      { key: "hero.titleHTML",    type: "html",            selector: ".hero-title" },
      { key: "hero.subtitle",     type: "text",            selector: ".hero-sub" },
      { key: "hero.dateLabel",    type: "text",            selector: ".date-stamp .ds-label" },
      { key: "hero.dateDay1",     type: "text",            selector: ".date-stamp .ds-nums .ds-n:nth-child(1)" },
      { key: "hero.dateDay2",     type: "text",            selector: ".date-stamp .ds-nums .ds-n:nth-child(3)" },
      { key: "hero.dateMonth",    type: "text",            selector: ".date-stamp .ds-month" },
      { key: "hero.dateFootL",    type: "text",            selector: ".date-stamp .ds-foot span:nth-child(1)" },
      { key: "hero.dateFootR",    type: "text",            selector: ".date-stamp .ds-foot span:nth-child(2)" },
      { key: "hero.bandLabel",    type: "text-after-icon", selector: "#cd-label" },
      { key: "hero.stat1Value",   type: "text",            selector: ".band-stats > span:nth-of-type(1) b" },
      { key: "hero.stat1Label",   type: "text",            selector: ".band-stats > span:nth-of-type(1) i" },
      { key: "hero.stat2Value",   type: "text",            selector: ".band-stats > span:nth-of-type(2) b" },
      { key: "hero.stat2Label",   type: "text",            selector: ".band-stats > span:nth-of-type(2) i" },
      { key: "hero.stat3Value",   type: "text",            selector: ".band-stats > span:nth-of-type(3) b" },
      { key: "hero.stat3Label",   type: "text",            selector: ".band-stats > span:nth-of-type(3) i" },
      { key: "hero.stat4Value",   type: "text",            selector: ".band-stats > span:nth-of-type(4) b" },
      { key: "hero.stat4Label",   type: "text",            selector: ".band-stats > span:nth-of-type(4) i" },

      // MARQUEE (list of strings → spans separated by ◇)
      {
        key: "marquee.items",
        type: "items",
        selector: ".marquee-track",
        template: (it) => `<span>${it} ◇</span>`,
      },

      // ABOUT (Hackathon Nedir?)
      { key: "about.eyebrow", type: "text", selector: "#hackathon .eyebrow" },
      { key: "about.title",   type: "html", selector: "#hackathon .section-title" },
      { key: "about.lead",    type: "html", selector: "#hackathon .lead" },
      { key: "about.card1Num",   type: "text", selector: "#hackathon .ex-card:nth-child(1) .ex-num" },
      { key: "about.card1Title", type: "text", selector: "#hackathon .ex-card:nth-child(1) h3" },
      { key: "about.card1Body",  type: "html", selector: "#hackathon .ex-card:nth-child(1) p" },
      { key: "about.card2Num",   type: "text", selector: "#hackathon .ex-card:nth-child(2) .ex-num" },
      { key: "about.card2Title", type: "text", selector: "#hackathon .ex-card:nth-child(2) h3" },
      { key: "about.card2Body",  type: "html", selector: "#hackathon .ex-card:nth-child(2) p" },
      { key: "about.card3Num",   type: "text", selector: "#hackathon .ex-card:nth-child(3) .ex-num" },
      { key: "about.card3Title", type: "text", selector: "#hackathon .ex-card:nth-child(3) h3" },
      { key: "about.card3Body",  type: "html", selector: "#hackathon .ex-card:nth-child(3) p" },
      { key: "about.card4Num",   type: "text", selector: "#hackathon .ex-card:nth-child(4) .ex-num" },
      { key: "about.card4Title", type: "text", selector: "#hackathon .ex-card:nth-child(4) h3" },
      { key: "about.card4Body",  type: "html", selector: "#hackathon .ex-card:nth-child(4) p" },

      // GOALS — 6 cards (icon, title, body)
      ...[1,2,3,4,5,6].flatMap(i => [
        { key: `goals.g${i}.icon`,  type: "text", selector: `.goals .goal:nth-child(${i}) .goal-icon` },
        { key: `goals.g${i}.title`, type: "text", selector: `.goals .goal:nth-child(${i}) h3` },
        { key: `goals.g${i}.body`,  type: "html", selector: `.goals .goal:nth-child(${i}) p` },
      ]),

      // WORKSHOPS — 5 atölye, each with several fields
      ...[1,2,3,4,5].flatMap(i => [
        { key: `ws.${i}.color`, type: "attr:data-color", selector: `.workshops .ws:nth-of-type(${i})` },
        { key: `ws.${i}.num`,   type: "text", selector: `.workshops .ws:nth-of-type(${i}) .ws-num` },
        { key: `ws.${i}.tag`,   type: "text", selector: `.workshops .ws:nth-of-type(${i}) .ws-tag` },
        { key: `ws.${i}.title`, type: "html", selector: `.workshops .ws:nth-of-type(${i}) .ws-title` },
        { key: `ws.${i}.hook`,  type: "text", selector: `.workshops .ws:nth-of-type(${i}) .ws-hook` },
        { key: `ws.${i}.intro`, type: "html", selector: `.workshops .ws:nth-of-type(${i}) .ws-body > p:first-child` },
        { key: `ws.${i}.agendaLabel`, type: "html", selector: `.workshops .ws:nth-of-type(${i}) .ws-question` },
        { key: `ws.${i}.agenda`, type: "list", selector: `.workshops .ws:nth-of-type(${i}) .ws-body ul` },
        { key: `ws.${i}.extra1Label`, type: "text", selector: `.workshops .ws:nth-of-type(${i}) .ws-art:nth-of-type(1) .art-label` },
        { key: `ws.${i}.extra1Body`,  type: "html", selector: `.workshops .ws:nth-of-type(${i}) .ws-art:nth-of-type(1)` },
        { key: `ws.${i}.extra2Label`, type: "text", selector: `.workshops .ws:nth-of-type(${i}) .ws-art:nth-of-type(2) .art-label` },
        { key: `ws.${i}.extra2Body`,  type: "html", selector: `.workshops .ws:nth-of-type(${i}) .ws-art:nth-of-type(2)` },
        { key: `ws.${i}.rolesLabel`,  type: "text", selector: `.workshops .ws:nth-of-type(${i}) .ws-roles span` },
        { key: `ws.${i}.roles`,       type: "html", selector: `.workshops .ws:nth-of-type(${i}) .ws-roles` },
      ]),

      // INFO (İyi Bilmek)
      { key: "info.eyebrow", type: "text", selector: "#bilgi .eyebrow" },
      { key: "info.title",   type: "html", selector: "#bilgi .section-title" },
      { key: "info.desc",    type: "html", selector: "#bilgi .section-desc" },
      ...[1,2,3,4].flatMap(i => [
        { key: `info.c${i}.icon`,  type: "text", selector: `.info-grid .info-card:nth-child(${i}) .info-icon` },
        { key: `info.c${i}.title`, type: "text", selector: `.info-grid .info-card:nth-child(${i}) h3` },
        { key: `info.c${i}.body`,  type: "html", selector: `.info-grid .info-card:nth-child(${i}) p` },
      ]),

      // AWARDS
      { key: "awards.eyebrow", type: "text", selector: ".awards-eyebrow" },
      { key: "awards.title",   type: "text", selector: ".awards-title" },
      { key: "awards.desc",    type: "html", selector: ".awards-desc" },
      {
        key: "awards.positive",
        type: "items",
        selector: ".awards-col.pos ul",
        template: (it) => `<li><span class="aw-badge p${it.weight}">${"+".repeat(it.weight)}</span><div><strong>${it.title}</strong>${it.note ? `<em>${it.note}</em>` : ""}</div></li>`,
      },
      {
        key: "awards.negative",
        type: "items",
        selector: ".awards-col.neg ul",
        template: (it) => `<li><span class="aw-badge n${it.weight}">${"–".repeat(it.weight)}</span><div><strong>${it.title}</strong>${it.note ? `<em>${it.note}</em>` : ""}</div></li>`,
      },

      // PROGRAM
      { key: "program.eyebrow", type: "text", selector: "#program .eyebrow" },
      { key: "program.title",   type: "html", selector: "#program .section-title" },
      { key: "program.desc",    type: "html", selector: "#program .section-desc" },
      { key: "program.day1Pill",    type: "text", selector: "#program .day:nth-child(1) .day-pill" },
      { key: "program.day1Heading", type: "html", selector: "#program .day:nth-child(1) .day-head h3" },
      { key: "program.day2Pill",    type: "text", selector: "#program .day:nth-child(2) .day-pill" },
      { key: "program.day2Heading", type: "html", selector: "#program .day:nth-child(2) .day-head h3" },
      {
        key: "program.day1Sessions",
        type: "items",
        selector: "#program .day:nth-child(1) .timeline",
        template: (it) => `<li><span class="t-time">${it.time}</span><span class="t-dot"></span><div><h4>${it.title}</h4><p>${it.body}</p></div></li>`,
      },
      {
        key: "program.day2Sessions",
        type: "items",
        selector: "#program .day:nth-child(2) .timeline",
        template: (it) => `<li><span class="t-time">${it.time}</span><span class="t-dot"></span><div><h4>${it.title}</h4><p>${it.body}</p></div></li>`,
      },

      // TEAM
      { key: "team.eyebrow", type: "text", selector: "#ekip .eyebrow" },
      { key: "team.title",   type: "html", selector: "#ekip .section-title" },
      { key: "team.desc",    type: "html", selector: "#ekip .section-desc" },
      ...[1,2,3].flatMap(i => [
        { key: `team.t${i}.name`,  type: "text", selector: `#ekip .team:nth-of-type(2) .member:nth-child(${i}) h4` },
        { key: `team.t${i}.role`,  type: "text", selector: `#ekip .team:nth-of-type(2) .member:nth-child(${i}) .m-role` },
        { key: `team.t${i}.bio`,   type: "html", selector: `#ekip .team:nth-of-type(2) .member:nth-child(${i}) .m-bio` },
        { key: `team.t${i}.initials`, type: "text", selector: `#ekip .team:nth-of-type(2) .member:nth-child(${i}) .m-photo` },
      ]),
      ...[1,2,3,4,5].flatMap(i => [
        { key: `team.s${i}.name`, type: "text", selector: `#ekip .team:nth-of-type(3) .member:nth-child(${i}) h4` },
        { key: `team.s${i}.role`, type: "text", selector: `#ekip .team:nth-of-type(3) .member:nth-child(${i}) .m-role` },
        { key: `team.s${i}.bio`,  type: "html", selector: `#ekip .team:nth-of-type(3) .member:nth-child(${i}) .m-bio` },
        { key: `team.s${i}.initials`, type: "text", selector: `#ekip .team:nth-of-type(3) .member:nth-child(${i}) .m-photo` },
      ]),

      // ARCHIVE — workshop archive cards
      ...[1,2,3,4,5].flatMap(i => [
        { key: `arch.ws${i}.num`,     type: "html", selector: `.ws-arch-grid .wsa:nth-child(${i}) .wsa-num` },
        { key: `arch.ws${i}.title`,   type: "html", selector: `.ws-arch-grid .wsa:nth-child(${i}) h4` },
        { key: `arch.ws${i}.desc`,    type: "html", selector: `.ws-arch-grid .wsa:nth-child(${i}) > .wsa-body > p` },
        { key: `arch.ws${i}.leadersLabel`, type: "text", selector: `.ws-arch-grid .wsa:nth-child(${i}) .wsa-leaders-label` },
        { key: `arch.ws${i}.leaders`, type: "text", selector: `.ws-arch-grid .wsa:nth-child(${i}) .wsa-leaders-names` },
        { key: `arch.ws${i}.photo`,   type: "attr:src", selector: `.ws-arch-grid .wsa:nth-child(${i}) .wsa-photo img` },
      ]),

      // CTA
      { key: "cta.badge",  type: "text", selector: ".cta-badge" },
      { key: "cta.title",  type: "html", selector: ".cta h2" },
      { key: "cta.body",   type: "html", selector: ".cta-inner > p" },
      { key: "cta.meta1",  type: "text", selector: ".cta-meta > span:nth-child(1)" },
      { key: "cta.meta2",  type: "text", selector: ".cta-meta > span:nth-child(2)" },
      { key: "cta.meta3",  type: "text", selector: ".cta-meta > span:nth-child(3)" },

      // PARTNERS
      { key: "partners.label",  type: "text", selector: ".partners-label" },
      { key: "partners.p1",     type: "text", selector: ".partners-list .partner:nth-of-type(1)" },
      { key: "partners.p2",     type: "text", selector: ".partners-list .partner:nth-of-type(2)" },
      { key: "partners.p3",     type: "text", selector: ".partners-list .partner:nth-of-type(3)" },

      // FOOTER
      { key: "footer.tag",      type: "html", selector: ".footer .foot-grid > div:first-child .foot-tag" },
      { key: "footer.bottom1",  type: "text", selector: ".foot-bottom span:nth-child(1)" },
      { key: "footer.bottom2",  type: "text", selector: ".foot-bottom span:nth-child(2)" },
    ];
  }

  function applyAll() {
    const edits = getEdits();
    if (!Object.keys(edits).length) return;
    const actions = buildActions();
    actions.forEach(a => applyOne(a, edits));

    // Apply countdown date override (used by script.js if exposed)
    if (edits["countdown.startDate"]) {
      window.__hekStart = edits["countdown.startDate"];
    }
    if (edits["countdown.endDate"]) {
      window.__hekEnd = edits["countdown.endDate"];
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyAll);
  } else {
    applyAll();
  }

  // Expose for admin panel iframe communication
  window.__hekApplyEdits = applyAll;
})();
