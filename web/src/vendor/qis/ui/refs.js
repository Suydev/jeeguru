// Starting states for what the ENGINE toggles later (button.disabled, element.hidden). As props, React would undo the
// engine's change on the next render and drop clicks on a button it holds as disabled, so they start from a ref once.
export const startDisabled = (element) => {
  if (element) element.disabled = true;
};

export const startHidden = (element) => {
  if (element) element.hidden = true;
};
