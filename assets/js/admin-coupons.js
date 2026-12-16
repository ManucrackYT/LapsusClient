(function () {
  'use strict';

  function byId(id) {
    return document.getElementById(id);
  }

  function setMessage(id, message, type) {
    var element = byId(id);
    if (!element) return;
    element.textContent = message;
    element.className = 'adm-status-message' + (type ? ' is-' + type : '');
    element.hidden = !message;
  }

  function notifySuccess(message, messageId) {
    setMessage(messageId, message, 'success');
    if (window.alertify) alertify.success(message);
  }

  function notifyError(message, messageId) {
    setMessage(messageId, message, 'error');
    if (window.alertify) alertify.error(message);
  }

  async function requestJson(url, options) {
    var response;

    try {
      response = await fetch(url, options);
    } catch (err) {
      throw new Error('Could not reach the server. ' + (err && err.message ? err.message : ''));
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
      throw new Error(message);
    }

    return data;
  }

  function fetchCoupon(code) {
    return requestJson('/admin/coupons/details?code=' + encodeURIComponent(code), {
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    }).then(function (data) {
      return data.coupon;
    });
  }

  function formatNumber(value) {
    var number = Number(value);
    if (!Number.isFinite(number)) return '0';
    return new Intl.NumberFormat().format(number);
  }

  function formatDate(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback || 'Never';
    var date = new Date(Number(value));
    if (isNaN(date.getTime())) return fallback || 'Unknown';
    return date.toLocaleString();
  }

  function toDateTimeLocal(value) {
    var date = new Date(Number(value));
    if (isNaN(date.getTime())) return '';
    function pad(number) {
      return String(number).padStart(2, '0');
    }
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function getCouponState(coupon) {
    if (coupon.active === false) return { label: 'Revoked', className: 'is-inactive' };
    if (coupon.expired) return { label: 'Expired', className: 'is-warning' };
    if (coupon.exhausted) return { label: 'Exhausted', className: 'is-warning' };
    return { label: 'Active', className: 'is-active' };
  }

  function setText(id, value) {
    var element = byId(id);
    if (element) element.textContent = value;
  }

  function renderDetails(coupon) {
    if (!coupon) return;

    var state = getCouponState(coupon);
    var badge = byId('couponDetailsStatus');

    setText('couponDetailsCode', coupon.code);
    if (badge) {
      badge.textContent = state.label;
      badge.className = 'adm-coupon-badge ' + state.className;
    }
    setText('couponDetailsUses', coupon.uses + ' / ' + coupon.maxUses);
    setText('couponDetailsExpires', formatDate(coupon.expiresAt, 'Never'));
    setText('couponDetailsCoins', formatNumber(coupon.coins));
    setText('couponDetailsRam', formatNumber(coupon.ram) + ' MB');
    setText('couponDetailsDisk', formatNumber(coupon.disk) + ' MB');
    setText('couponDetailsCpu', formatNumber(coupon.cpu) + '%');
    setText('couponDetailsServers', formatNumber(coupon.servers));
    setText('couponDetailsCreated', formatDate(coupon.createdAt, 'Unknown'));

    var result = byId('couponDetailsResult');
    if (result) result.hidden = false;
  }

  function populateEditForm(coupon) {
    var editForm = byId('couponEditForm');
    var editCode = byId('editCode');
    var editFields = byId('couponEditFields');
    var editActive = byId('editActive');

    if (!editForm || !editCode || !editFields || !editActive) return;

    function setValue(name, value) {
      if (editForm.elements[name]) {
        editForm.elements[name].value = value === undefined || value === null ? '' : value;
      }
    }

    setValue('code', coupon.code);
    setValue('coins', coupon.coins);
    setValue('ram', coupon.ram);
    setValue('disk', coupon.disk);
    setValue('cpu', coupon.cpu);
    setValue('servers', coupon.servers);
    setValue('maxUses', coupon.maxUses);
    setValue('uses', coupon.uses);
    setValue('expiresAt', coupon.expiresAt ? toDateTimeLocal(coupon.expiresAt) : '');

    editActive.checked = coupon.active !== false;
    editCode.readOnly = true;
    editFields.hidden = false;
  }

  var detailsForm = byId('couponDetailsForm');
  if (detailsForm) {
    detailsForm.addEventListener('submit', function (event) {
      event.preventDefault();

      var code = detailsForm.elements.code.value.trim();
      if (!code) {
        notifyError('Enter a coupon code.', 'couponDetailsMessage');
        return;
      }

      setMessage('couponDetailsMessage', 'Loading coupon...', '');

      fetchCoupon(code).then(function (coupon) {
        renderDetails(coupon);
        detailsForm.elements.code.value = coupon.code;
        setMessage('couponDetailsMessage', '', '');
      }).catch(function (err) {
        var result = byId('couponDetailsResult');
        if (result) result.hidden = true;
        notifyError(err.message || 'Could not load coupon.', 'couponDetailsMessage');
      });
    });
  }

  var editForm = byId('couponEditForm');
  var editCode = byId('editCode');
  var editFields = byId('couponEditFields');
  var editActive = byId('editActive');
  var loadedCode = null;

  function loadEditCoupon(code) {
    code = String(code || '').trim();

    if (!code) {
      notifyError('Enter a coupon code.', 'couponEditMessage');
      return;
    }

    setMessage('couponEditMessage', 'Loading coupon...', '');

    fetchCoupon(code).then(function (coupon) {
      loadedCode = coupon.code;
      populateEditForm(coupon);
      setMessage('couponEditMessage', 'Loaded coupon ' + coupon.code + '.', '');
    }).catch(function (err) {
      loadedCode = null;
      if (editCode) editCode.readOnly = false;
      if (editFields) editFields.hidden = true;
      notifyError(err.message || 'Could not load coupon.', 'couponEditMessage');
    });
  }

  var editLoad = byId('couponEditLoad');
  if (editLoad) {
    editLoad.addEventListener('click', function () {
      loadEditCoupon(editCode ? editCode.value : '');
    });
  }

  if (editCode) {
    editCode.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        loadEditCoupon(editCode.value);
      }
    });
  }

  if (editForm) {
    editForm.addEventListener('submit', function (event) {
      event.preventDefault();

      if (!loadedCode) {
        notifyError('Load a coupon before saving changes.', 'couponEditMessage');
        return;
      }

      var payload = {
        code: loadedCode,
        coins: editForm.elements.coins.value,
        ram: editForm.elements.ram.value,
        disk: editForm.elements.disk.value,
        cpu: editForm.elements.cpu.value,
        servers: editForm.elements.servers.value,
        maxUses: editForm.elements.maxUses.value,
        uses: editForm.elements.uses.value,
        expiresAt: editForm.elements.expiresAt.value || null,
        active: !!(editActive && editActive.checked)
      };

      var save = byId('couponEditSave');
      if (save) save.disabled = true;
      setMessage('couponEditMessage', 'Saving changes...', '');

      requestJson('/admin/coupons/update', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(payload)
      }).then(function (data) {
        if (data.coupon) {
          loadedCode = data.coupon.code;
          populateEditForm(data.coupon);
          renderDetails(data.coupon);

          var detailsCode = byId('detailsCode');
          if (detailsCode) detailsCode.value = data.coupon.code;
          setMessage('couponDetailsMessage', '', '');
        }
        notifySuccess(data.message || 'Coupon updated.', 'couponEditMessage');
      }).catch(function (err) {
        notifyError(err.message || 'Could not save coupon.', 'couponEditMessage');
      }).then(function () {
        if (save) save.disabled = false;
      });
    });
  }

  var editReset = byId('couponEditReset');
  if (editReset) {
    editReset.addEventListener('click', function () {
      if (!editForm) return;

      loadedCode = null;
      editForm.reset();
      if (editCode) {
        editCode.readOnly = false;
        editCode.focus();
      }
      if (editFields) editFields.hidden = true;
      setMessage('couponEditMessage', '', '');
    });
  }

  var detailsEdit = byId('couponDetailsEdit');
  if (detailsEdit) {
    detailsEdit.addEventListener('click', function () {
      var detailsCode = byId('detailsCode');
      if (!detailsCode) return;

      var code = detailsCode.value.trim();
      if (!code) return;

      if (editCode) editCode.value = code;
      loadEditCoupon(code);

      if (editForm) editForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function generateRandomString(length) {
    var characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var result = '';
    for (var i = 0; i < length; i++) {
      result += characters.charAt(Math.floor(Math.random() * characters.length));
    }
    return result;
  }

  function showCopyPopup() {
    var popup = byId('popup');
    if (!popup) return;
    popup.classList.add('show');
    setTimeout(function () {
      popup.classList.remove('show');
    }, 2000);
  }

  var generateButton = byId('couponGenerate');
  if (generateButton) {
    generateButton.addEventListener('click', function () {
      var codeInput = byId('codeInput');
      if (!codeInput) return;

      var code = generateRandomString(20);
      codeInput.value = code;

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(showCopyPopup).catch(function () {
          codeInput.select();
        });
      } else {
        codeInput.select();
      }
    });
  }
})();
