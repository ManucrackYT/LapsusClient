(function () {
  'use strict';

  var ICONS = {
    danger: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 9v4m0 4h.01M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    question: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 17h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="M12 11v5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M12 8h.01" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="m13.5 6.5 3 3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    close: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
  };

  var uid = 0;

  function iconName(options) {
    if (options.icon) return options.icon;
    if (options.danger) return 'danger';
    if (options.mode === 'prompt') return 'edit';
    if (options.mode === 'alert') return 'info';
    return 'question';
  }

  function defaultTitle(mode) {
    if (mode === 'alert') return 'Notice';
    if (mode === 'prompt') return 'Enter a value';
    return 'Please confirm';
  }

  function defaultConfirm(mode) {
    if (mode === 'alert') return 'OK';
    if (mode === 'prompt') return 'Continue';
    return 'Confirm';
  }

  function open(options) {
    options = options || {};

    var mode = options.mode || 'confirm';

    return new Promise(function (resolve) {
      var settled = false;
      var overlay = document.createElement('div');
      overlay.className = 'ln-dialog-overlay';

      var panel = document.createElement('div');
      panel.className = 'ln-dialog-panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');

      var titleId = 'ln-dialog-title-' + (++uid);
      panel.setAttribute('aria-labelledby', titleId);

      var head = document.createElement('div');
      head.className = 'ln-dialog-head';

      var icon = document.createElement('span');
      icon.className = 'ln-dialog-icon is-' + iconName(options);
      icon.innerHTML = ICONS[iconName(options)] || ICONS.question;
      head.appendChild(icon);

      var heading = document.createElement('div');
      heading.className = 'ln-dialog-heading';

      var title = document.createElement('h2');
      title.className = 'ln-dialog-title';
      title.id = titleId;
      title.textContent = options.title || defaultTitle(mode);
      heading.appendChild(title);

      head.appendChild(heading);
      panel.appendChild(head);

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ln-dialog-x';
      closeBtn.setAttribute('aria-label', 'Close dialog');
      closeBtn.innerHTML = ICONS.close;
      panel.appendChild(closeBtn);

      var body = document.createElement('div');
      body.className = 'ln-dialog-body';

      if (options.message) {
        var message = document.createElement('p');
        message.className = 'ln-dialog-message';
        message.textContent = options.message;
        body.appendChild(message);
      }

      var input = null;
      if (mode === 'prompt') {
        input = document.createElement('input');
        input.className = 'ln-dialog-input';
        input.type = options.inputType || 'text';
        input.value = options.value != null ? String(options.value) : '';
        if (options.placeholder) input.placeholder = options.placeholder;
        if (options.maxLength) input.maxLength = options.maxLength;
        body.appendChild(input);
      }

      panel.appendChild(body);

      var foot = document.createElement('div');
      foot.className = 'ln-dialog-foot';

      var cancelBtn = null;
      if (mode !== 'alert') {
        cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ln-dialog-btn';
        cancelBtn.textContent = options.cancelText || 'Cancel';
        foot.appendChild(cancelBtn);
      }

      var confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'ln-dialog-btn ' + (options.danger ? 'is-danger' : 'is-primary');
      confirmBtn.textContent = options.confirmText || defaultConfirm(mode);
      foot.appendChild(confirmBtn);
      panel.appendChild(foot);

      overlay.appendChild(panel);
      document.body.appendChild(overlay);

      var lastActive = document.activeElement;
      var prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';

      function cancelValue() {
        if (mode === 'confirm') return false;
        if (mode === 'prompt') return null;
        return undefined;
      }

      function confirmValue() {
        if (mode === 'confirm') return true;
        if (mode === 'prompt') return input ? input.value : '';
        return undefined;
      }

      function cleanup() {
        overlay.classList.remove('is-open');
        document.removeEventListener('keydown', onKey, true);
        document.body.style.overflow = prevOverflow;
        overlay.removeEventListener('mousedown', onOverlayDown);
        window.setTimeout(function () {
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        }, 160);
        if (lastActive && typeof lastActive.focus === 'function') {
          try { lastActive.focus({ preventScroll: true }); } catch (error) { try { lastActive.focus(); } catch (e) {} }
        }
      }

      function close(result) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      }

      function onKey(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          close(cancelValue());
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          if (cancelBtn && document.activeElement === cancelBtn) {
            close(cancelValue());
          } else {
            close(confirmValue());
          }
        }
      }

      confirmBtn.addEventListener('click', function () { close(confirmValue()); });
      if (cancelBtn) cancelBtn.addEventListener('click', function () { close(cancelValue()); });
      closeBtn.addEventListener('click', function () { close(cancelValue()); });

      function onOverlayDown(event) {
        if (event.target === overlay) close(cancelValue());
      }

      overlay.addEventListener('mousedown', onOverlayDown);
      document.addEventListener('keydown', onKey, true);

      window.requestAnimationFrame(function () {
        overlay.classList.add('is-open');
      });

      window.setTimeout(function () {
        if (mode === 'prompt' && input) {
          input.focus();
          try { input.select(); } catch (error) {}
        } else {
          confirmBtn.focus();
        }
      }, 30);
    });
  }

  function normalize(options) {
    if (typeof options === 'string') return { message: options };
    return options || {};
  }

  function confirmDialog(options) {
    var opts = normalize(options);
    opts.mode = 'confirm';
    return open(opts);
  }

  function alertDialog(options) {
    var opts = normalize(options);
    opts.mode = 'alert';
    return open(opts).then(function () {});
  }

  function promptDialog(options) {
    var opts = normalize(options);
    opts.mode = 'prompt';
    return open(opts);
  }

  window.LN = window.LN || {};
  window.LN.dialog = {
    open: open,
    confirm: confirmDialog,
    alert: alertDialog,
    prompt: promptDialog
  };
  window.LN.confirm = confirmDialog;
  window.LN.alert = alertDialog;
  window.LN.prompt = promptDialog;
})();
