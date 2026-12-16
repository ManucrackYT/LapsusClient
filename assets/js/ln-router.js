(function () {
  'use strict';

  if (window.__lnRouterReady) return;
  window.__lnRouterReady = true;

  window.lnOnReady = function (callback) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', callback, { once: true });
    } else {
      callback();
    }
  };

  var PAGE_ID = 'ln-page';
  var NAV_WRAPPER_ID = 'ln-nav';
  var NAV_SELECTOR = '#ln-panel';
  var FULL_LOAD_PATHS = ['/logout', '/login', '/earn'];
  var JS_TYPES = ['', 'text/javascript', 'application/javascript', 'module'];
  var activeRequest = 0;

  function currentPage() {
    return document.getElementById(PAGE_ID);
  }

  function normalizePath(value) {
    try {
      var url = new URL(value, window.location.href);
      return url.pathname.replace(/\/+$/, '') || '/';
    } catch (error) {
      return '/';
    }
  }

  function isFullLoad(url) {
    var path = normalizePath(url.href || url);
    return FULL_LOAD_PATHS.indexOf(path) !== -1;
  }

  function navType(root) {
    var panel = root.querySelector ? root.querySelector(NAV_SELECTOR) : null;
    return panel ? (panel.getAttribute('aria-label') || '') : '';
  }

  function markStyles(root) {
    var styles = root.querySelectorAll('style');
    for (var i = 0; i < styles.length; i++) {
      styles[i].setAttribute('data-ln-page-style', '');
    }
  }

  function swapStyles(doc) {
    var oldStyles = document.head.querySelectorAll('style[data-ln-page-style]');
    for (var i = oldStyles.length - 1; i >= 0; i--) {
      oldStyles[i].parentNode.removeChild(oldStyles[i]);
    }

    var allStyles = doc.querySelectorAll('style');
    for (var j = 0; j < allStyles.length; j++) {
      var style = allStyles[j];
      if (style.closest('#' + PAGE_ID)) continue;
      var copy = document.createElement('style');
      Array.prototype.forEach.call(style.attributes, function (attribute) {
        copy.setAttribute(attribute.name, attribute.value);
      });
      copy.textContent = style.textContent;
      copy.setAttribute('data-ln-page-style', '');
      document.head.appendChild(copy);
    }

    markStyles(document);
  }

  function syncHeadScripts(doc) {
    var existing = {};
    var current = document.head.querySelectorAll('script[src]');
    for (var i = 0; i < current.length; i++) {
      existing[current[i].src] = true;
    }

    var incoming = doc.querySelectorAll('script[src]');
    for (var j = 0; j < incoming.length; j++) {
      var script = incoming[j];
      if (script.closest('#' + PAGE_ID)) continue;
      if (existing[script.src]) continue;

      var copy = document.createElement('script');
      copy.src = script.src;
      if (script.async) copy.async = true;
      if (script.defer) copy.defer = true;
      document.head.appendChild(copy);
      existing[script.src] = true;
    }
  }

  function runScripts(root, options) {
    options = options || {};
    var loaded = {};
    var currentScripts = document.querySelectorAll('script[src]');
    for (var i = 0; i < currentScripts.length; i++) {
      if (!root.contains(currentScripts[i])) {
        loaded[currentScripts[i].src] = true;
      }
    }

    var scripts = root.querySelectorAll('script');
    for (var j = 0; j < scripts.length; j++) {
      var old = scripts[j];
      var type = old.type || '';
      if (JS_TYPES.indexOf(type) === -1) continue;

      var src = old.getAttribute('src');
      if (src) {
        if (options.inlineOnly) {
          old.setAttribute('data-ln-skipped', '');
          continue;
        }
        var absolute = new URL(src, window.location.href).href;
        if (loaded[absolute]) {
          old.setAttribute('data-ln-skipped', '');
          continue;
        }
        loaded[absolute] = true;
      }

      var copy = document.createElement('script');
      Array.prototype.forEach.call(old.attributes, function (attribute) {
        copy.setAttribute(attribute.name, attribute.value);
      });
      copy.textContent = old.textContent;
      old.parentNode.replaceChild(copy, old);
    }
  }

  function syncBody(doc) {
    if (!doc.body) return;
    document.body.className = doc.body.className;
    var style = doc.body.getAttribute('style');
    if (style) document.body.setAttribute('style', style);
    else document.body.removeAttribute('style');

    var icon = doc.querySelector('link[rel~="icon"]');
    var currentIcon = document.querySelector('link[rel~="icon"]');
    if (icon && currentIcon) currentIcon.href = icon.href;
  }

  function closeNav() {
    var panel = document.getElementById('ln-panel');
    var shade = document.getElementById('ln-shade');
    var toggle = document.getElementById('ln-toggle');
    if (panel) panel.classList.remove('is-on');
    if (shade) shade.classList.remove('is-on');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  function updateActive() {
    var path = normalizePath(window.location.href);
    var search = window.location.search;
    var links = document.querySelectorAll(NAV_SELECTOR + ' a.ln-item');
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      var linkUrl = new URL(link.href, window.location.href);
      var rootsMatch = normalizePath(link.href) === path;
      var searchMatch = !linkUrl.search || linkUrl.search === search;
      var active = rootsMatch && searchMatch && !link.target;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }

  function setBusy(busy) {
    var page = currentPage();
    if (!page) return;
    if (busy) page.setAttribute('aria-busy', 'true');
    else page.removeAttribute('aria-busy');
  }

  function navigate(rawUrl, options) {
    options = options || {};
    var url = new URL(rawUrl, window.location.href);
    var requestId = ++activeRequest;

    if (url.origin !== window.location.origin || isFullLoad(url)) {
      window.location.assign(url.href);
      return Promise.resolve(false);
    }

    if (normalizePath(url.href) === normalizePath(window.location.href) && !options.popstate) {
      closeNav();
      window.scrollTo(0, 0);
      return Promise.resolve(false);
    }

    setBusy(true);

    return fetch(url.href, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-Lapsus-Nav': '1' }
    }).then(function (response) {
      if (requestId !== activeRequest) return null;
      if (!response.ok) throw new Error('Navigation request failed');

      var finalUrl = new URL(response.url, window.location.href);
      if (finalUrl.origin !== window.location.origin || isFullLoad(finalUrl)) {
        window.location.assign(finalUrl.href);
        return null;
      }

      return response.text().then(function (html) {
        if (requestId !== activeRequest) return null;
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var nextPage = doc.getElementById(PAGE_ID);
        var page = currentPage();
        var nextNav = doc.getElementById(NAV_WRAPPER_ID);
        var currentNav = document.getElementById(NAV_WRAPPER_ID);
        var replaceNav = navType(doc) !== navType(document);

        if (!page || !nextPage || (replaceNav && (!nextNav || !currentNav))) {
          window.location.assign(response.url || url.href);
          return null;
        }

        document.title = doc.title || document.title;
        syncBody(doc);
        swapStyles(doc);
        syncHeadScripts(doc);

        if (!options.popstate) {
          window.history.pushState({ lnRouter: true }, '', response.url || url.href);
        }

        if (replaceNav) {
          if (window.__lnNavCleanup) window.__lnNavCleanup();
          currentNav.parentNode.replaceChild(document.importNode(nextNav, true), currentNav);
          runScripts(document.getElementById(NAV_WRAPPER_ID), { inlineOnly: true });
        }

        page.parentNode.replaceChild(document.importNode(nextPage, true), page);
        runScripts(currentPage());

        closeNav();
        updateActive();
        setBusy(false);
        window.scrollTo(0, 0);
        window.dispatchEvent(new CustomEvent('ln:navigated', {
          detail: { url: response.url || url.href, title: document.title }
        }));
        return true;
      });
    }).catch(function () {
      if (requestId !== activeRequest) return false;
      setBusy(false);
      window.location.assign(rawUrl);
      return false;
    });
  }

  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    var link = event.target && event.target.closest ? event.target.closest(NAV_SELECTOR + ' a.ln-item') : null;
    if (!link || link.target && link.target !== '_self' || link.hasAttribute('download')) return;

    var href = link.getAttribute('href');
    if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0) return;

    var url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin || isFullLoad(url)) return;

    event.preventDefault();
    navigate(url.href);
  });

  window.addEventListener('popstate', function (event) {
    if (!event.state || !event.state.lnRouter) return;
    navigate(window.location.href, { popstate: true });
  });

  markStyles(document);
  updateActive();
  window.lnNavigate = navigate;
})();
