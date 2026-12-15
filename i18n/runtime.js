/* Aarick's Coding Plan Value Index — i18n runtime (zero dependencies, file:// ready).
   English is the default. A ?lang=de|zh URL parameter or a saved choice overrides it.
   Dictionaries are registered by i18n/<lang>.js as window.CPT_I18N.<lang>. */

(function () {
  "use strict";

  const DICTS = window.CPT_I18N || {};
  const DEFAULT_LANG = "en";
  const SUPPORTED = ["en", "de", "zh"];
  const LOCALES = { en: "en-US", de: "de-DE", zh: "zh-CN" };
  const HTML_LANG = { en: "en", de: "de", zh: "zh-CN" };
  const STORAGE_KEY = "cpt-lang";

  const listeners = [];
  const formatterCache = new Map();
  const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function normalize(code) {
    const c = String(code || "").trim().toLowerCase().slice(0, 2);
    return SUPPORTED.includes(c) ? c : null;
  }

  function detectInitial() {
    try {
      const fromUrl = normalize(new URLSearchParams(window.location.search).get("lang"));
      if (fromUrl) return fromUrl;
    } catch (e) {
      // URL parsing unavailable; fall through to the saved choice.
    }
    try {
      const saved = normalize(window.localStorage.getItem(STORAGE_KEY));
      if (saved) return saved;
    } catch (e) {
      // Storage blocked (privacy mode); fall through to the default.
    }
    return DEFAULT_LANG;
  }

  let current = detectInitial();

  function lookup(lang, key) {
    const dict = DICTS[lang];
    return dict && hasOwn(dict, key) ? dict[key] : undefined;
  }

  function has(key) {
    return lookup(current, key) !== undefined || lookup(DEFAULT_LANG, key) !== undefined;
  }

  /** Translation as trusted HTML; {placeholders} are filled with HTML-escaped values. */
  function t(key, params) {
    let template = lookup(current, key);
    if (template === undefined) template = lookup(DEFAULT_LANG, key);
    if (template === undefined) return esc(key);
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name) => (hasOwn(params, name) ? esc(params[name]) : match));
  }

  function formatter(options) {
    const cacheKey = `${current}|${JSON.stringify(options)}`;
    if (!formatterCache.has(cacheKey)) {
      let fmt;
      try {
        fmt = new Intl.NumberFormat(LOCALES[current], options);
      } catch (e) {
        // Older engines lack currencyDisplay "narrowSymbol".
        fmt = new Intl.NumberFormat(LOCALES[current], { ...options, currencyDisplay: "symbol" });
      }
      formatterCache.set(cacheKey, fmt);
    }
    return formatterCache.get(cacheKey);
  }

  const isNum = (v) => typeof v === "number" && Number.isFinite(v);

  function num(v, digits = 1) {
    return isNum(v) ? formatter({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v) : "—";
  }

  function int(v) {
    return isNum(v) ? formatter({ maximumFractionDigits: 0 }).format(Math.round(v)) : "—";
  }

  function usd(v, digits = 0) {
    if (!isNum(v)) return "—";
    return formatter({
      style: "currency",
      currency: "USD",
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(v);
  }

  /** v is in percent units: pct(18.4) -> "18.4%" (en) / "18,4 %" (de). */
  function pct(v, digits = 1) {
    if (!isNum(v)) return "—";
    return formatter({ style: "percent", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v / 100);
  }

  function mult(v, digits = 0) {
    return isNum(v) ? `${num(v, digits)}×` : "—";
  }

  function date(isoDate) {
    const day = String(isoDate || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
    try {
      return new Intl.DateTimeFormat(LOCALES[current], { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(`${day}T00:00:00Z`)
      );
    } catch (e) {
      return day;
    }
  }

  /** Re-translate static markup: data-i18n (inner HTML) and data-i18n-attr="attr:key;attr2:key2". */
  function applyStatic(root) {
    const scope = root || document;
    scope.querySelectorAll("[data-i18n]").forEach((el) => {
      el.innerHTML = t(el.getAttribute("data-i18n"));
    });
    scope.querySelectorAll("[data-i18n-attr]").forEach((el) => {
      el.getAttribute("data-i18n-attr")
        .split(";")
        .forEach((pair) => {
          const [attr, key] = pair.split(":").map((s) => s.trim());
          if (attr && key) el.setAttribute(attr, t(key));
        });
    });
    document.documentElement.setAttribute("lang", HTML_LANG[current]);
    document.title = t("meta.title");
    const description = document.querySelector('meta[name="description"]');
    if (description) description.setAttribute("content", t("meta.description"));
  }

  function rememberChoice(lang) {
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch (e) {
      // Storage blocked; the choice lasts for this page view only.
    }
    try {
      const url = new URL(window.location.href);
      if (lang === DEFAULT_LANG) url.searchParams.delete("lang");
      else url.searchParams.set("lang", lang);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch (e) {
      // file:// pages may refuse history updates; the saved choice still applies.
    }
  }

  function setLang(lang) {
    current = normalize(lang) || DEFAULT_LANG;
    rememberChoice(current);
    applyStatic();
    listeners.forEach((fn) => fn(current));
  }

  function onChange(fn) {
    listeners.push(fn);
  }

  window.CPTi18n = Object.freeze({
    SUPPORTED,
    DEFAULT_LANG,
    get lang() {
      return current;
    },
    t,
    has,
    esc,
    num,
    int,
    usd,
    pct,
    mult,
    date,
    applyStatic,
    setLang,
    onChange,
  });
})();
