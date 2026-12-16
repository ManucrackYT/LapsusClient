(function () {
  'use strict';

  function setStatus(id, message, type) {
    var status = document.querySelector('[data-news-status="' + id + '"]');
    if (!status) return;
    status.textContent = message;
    status.className = 'adm-location-status' + (type ? ' is-' + type : '');
    status.hidden = !message;
  }

  function notifySuccess(id, message) {
    setStatus(id, message, 'success');
    if (window.alertify) alertify.success(message);
  }

  function notifyError(id, message) {
    setStatus(id, message, 'error');
    if (window.alertify) alertify.error(message);
  }

  function getCard(id) {
    return document.querySelector('[data-news-card="' + id + '"]');
  }

  function isHidden(id) {
    var card = getCard(id);
    return !!card && card.getAttribute('data-news-hidden') === 'true';
  }

  function applyHiddenState(id, hidden) {
    var card = getCard(id);
    if (card) card.setAttribute('data-news-hidden', hidden ? 'true' : 'false');

    var badge = document.querySelector('[data-news-badge="' + id + '"]');
    if (badge) {
      badge.textContent = hidden ? 'Hidden' : 'Visible';
      badge.classList.toggle('is-hidden', !!hidden);
    }

    var toggle = document.querySelector('[data-news-toggle="' + id + '"]');
    if (toggle) toggle.textContent = hidden ? 'Show on dashboard' : 'Hide from dashboard';
  }

  async function postNews(payload, successMessage) {
    var response;
    try {
      response = await fetch('/admin/news/save', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      console.error('News request failed', err);
      return { ok: false, message: 'Could not reach the server. ' + (err && err.message ? err.message : '') };
    }

    var raw = '';
    try {
      raw = await response.text();
    } catch (err) {
      raw = '';
    }

    var data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (err) {
      data = {};
    }

    if (!response.ok || data.status !== 'success') {
      var message = data.message || raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
      if (!message) message = 'The request failed with status ' + response.status + '.';
      console.error('News request failed', response.status, raw);
      return { ok: false, message: message };
    }

    return { ok: true, message: data.message || successMessage, hidden: data.hidden === true };
  }

  function saveNews(id) {
    var form = document.querySelector('[data-news-form="' + id + '"]');
    if (!form) return;

    var submit = document.querySelector('[data-news-submit="' + id + '"]');
    if (submit) submit.disabled = true;
    setStatus(id, 'Saving news...', '');

    postNews({
      id: id,
      type: form.elements.type.value,
      title: form.elements.title.value,
      message: form.elements.message.value,
      button_text: form.elements.button_text.value,
      button_link: form.elements.button_link.value
    }, 'News updated.').then(function (result) {
      if (result.ok) {
        applyHiddenState(id, result.hidden);
        notifySuccess(id, result.message);
      } else {
        notifyError(id, result.message);
      }
    }).finally(function () {
      if (submit) submit.disabled = false;
    });
  }

  function toggleNews(id) {
    var hidden = !isHidden(id);
    var toggle = document.querySelector('[data-news-toggle="' + id + '"]');
    if (toggle) toggle.disabled = true;
    setStatus(id, hidden ? 'Hiding news...' : 'Showing news...', '');

    postNews({ id: id, hidden: hidden }, hidden ? 'News hidden.' : 'News shown.').then(function (result) {
      if (result.ok) {
        applyHiddenState(id, result.hidden);
        notifySuccess(id, result.message);
      } else {
        notifyError(id, result.message);
      }
    }).finally(function () {
      if (toggle) toggle.disabled = false;
    });
  }

  document.querySelectorAll('[data-news-form]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      saveNews(form.getAttribute('data-news-form'));
    });
  });

  document.querySelectorAll('[data-news-toggle]').forEach(function (button) {
    button.addEventListener('click', function () {
      toggleNews(button.getAttribute('data-news-toggle'));
    });
  });

  window.saveNews = saveNews;
  window.toggleNews = toggleNews;
})();
