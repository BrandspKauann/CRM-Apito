(() => {
  let pressedBackdrop = null;

  function backdropDialog(event) {
    const dialog = event.target;
    if (!(dialog instanceof HTMLDialogElement) || !dialog.open) return null;
    const {left, right, top, bottom} = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
      ? dialog : null;
  }

  document.addEventListener('pointerdown', event => {
    pressedBackdrop = event.isPrimary && event.button === 0 ? backdropDialog(event) : null;
  }, true);

  document.addEventListener('pointercancel', () => { pressedBackdrop = null; }, true);

  document.addEventListener('click', event => {
    const dialog = pressedBackdrop;
    pressedBackdrop = null;
    if (dialog && backdropDialog(event) === dialog) {
      if (typeof dialog.requestClose === 'function') {
        dialog.requestClose();
      } else if (dialog.dispatchEvent(new Event('cancel', {cancelable:true}))) {
        dialog.close();
      }
    }
    for (const menu of document.querySelectorAll('details[data-dismiss-outside][open]')) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  }, true);
})();
