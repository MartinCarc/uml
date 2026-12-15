/* Editable numbers use Spanish punctuation and keep native numeric constraints. */
(() => {
  const selector = '[data-number-input]';
  const localNumber = /^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;
  const display = new Intl.NumberFormat('es-AR', { useGrouping: 'always', maximumFractionDigits: 20 });
  const nativeNumber = document.createElement('input');
  nativeNumber.type = 'number';

  U.numberInput = ({ value, step, required, ...attributes }) => {
    const inputMode = step === 'any' || Number(step) % 1 ? 'decimal' : 'numeric';
    const attrs = Object.entries({ ...attributes, step })
      .filter(([, entry]) => entry != null)
      .map(([key, entry]) => ` ${key}="${U.esc(entry)}"`).join('');
    const formatted = value == null || value === '' || !Number.isFinite(Number(value)) ? '' : display.format(value);
    return `<input type="text" data-number-input inputmode="${inputMode}" value="${formatted}"${required ? ' required' : ''}${attrs}>`;
  };

  U.numberValue = input => {
    const value = input.value;
    return value === '' || !localNumber.test(value) ? '' : value.replaceAll('.', '').replace(',', '.');
  };

  U.validateNumberInput = input => {
    const value = U.numberValue(input);
    for (const key of ['min', 'max', 'step']) {
      if (input.hasAttribute(key)) nativeNumber.setAttribute(key, input.getAttribute(key));
      else nativeNumber.removeAttribute(key);
    }
    nativeNumber.setAttribute('value', input.defaultValue.replaceAll('.', '').replace(',', '.'));
    nativeNumber.value = value;
    input.setCustomValidity(input.value !== '' && (value === '' || nativeNumber.value === '')
      ? 'Ingresá un número válido. Usá una coma para los decimales.'
      : nativeNumber.validationMessage);
  };

  U.numericFormData = form => {
    const values = new FormData(form);
    for (const input of form.elements) {
      if (input.matches(selector) && input.name && !input.matches(':disabled')) {
        values.set(input.name, U.numberValue(input));
      }
    }
    return values;
  };

  document.addEventListener('input', ({ target: input }) => {
    if (!input.matches?.(selector)) return;
    const value = input.value;
    const raw = value.replaceAll('.', '');
    if (/^-?\d*(,\d*)?$/.test(raw)) {
      const [integer, fraction] = raw.split(',');
      const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
      const formatted = fraction === undefined ? grouped : `${grouped},${fraction}`;
      if (value !== formatted) {
        const before = value.slice(0, input.selectionStart).replaceAll('.', '').length;
        let caret = 0;
        for (let seen = 0; seen < before; caret++) {
          if (formatted[caret] !== '.') seen++;
        }
        input.value = formatted;
        input.setSelectionRange(caret, caret);
      }
    }
    U.validateNumberInput(input);
  }, true);

  document.addEventListener('paste', event => {
    const input = event.target;
    if (!input.matches?.(selector) || !event.clipboardData) return;
    const pasted = event.clipboardData.getData('text').trim();
    event.preventDefault();
    if (!localNumber.test(pasted)) {
      U.toast('Pegá un número válido. Usá puntos para los miles y coma para los decimales.', 'error');
      return;
    }
    input.setRangeText(pasted.replaceAll('.', ''), input.selectionStart, input.selectionEnd, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  document.addEventListener('submit', event => {
    const fields = Array.from(event.target.elements).filter(input => input.matches(selector));
    for (const input of fields) {
      U.validateNumberInput(input);
      if (!input.reportValidity()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        break;
      }
    }
  }, true);
})();
