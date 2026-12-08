import { useEffect, useState } from 'react';

// Open until a click outside or Escape, both seen first in the capture phase as the player's popovers always did.
// onEscape runs after an Escape closes it.
const usePopover = (wrapRef, onEscape) => {
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (!isOpen) return undefined;
    const off = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape') return;
      if (event.type === 'click' && wrapRef.current?.contains(event.target)) return;
      setIsOpen(false);
      if (event.type === 'keydown') onEscape?.();
    };
    document.addEventListener('click', off, true);
    document.addEventListener('keydown', off, true);
    return () => {
      document.removeEventListener('click', off, true);
      document.removeEventListener('keydown', off, true);
    };
  }, [isOpen, wrapRef, onEscape]);
  return [isOpen, setIsOpen];
};

export default usePopover;
