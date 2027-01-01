'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';

type HelpTipProps = {
  label: string;
  text: string;
};

export default function HelpTip({ label, text }: HelpTipProps) {
  const [open, setOpen] = useState(false);
  const [shiftX, setShiftX] = useState(0);
  const [placeBelow, setPlaceBelow] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const tipId = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const clamp = () => {
      const tip = tipRef.current;
      const btn = wrapRef.current?.querySelector('button');
      if (!tip || !btn) return;
      const br = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const pad = 12;
      const width = tip.offsetWidth || Math.min(260, vw - pad * 2);
      const naturalLeft = br.left + br.width / 2 - width / 2;
      const naturalRight = naturalLeft + width;
      let dx = 0;
      if (naturalLeft < pad) dx = pad - naturalLeft;
      else if (naturalRight > vw - pad) dx = vw - pad - naturalRight;
      setShiftX(Math.round(dx));
      setPlaceBelow(br.top < 110);
    };
    clamp();
    window.addEventListener('resize', clamp);
    window.addEventListener('scroll', clamp, true);
    return () => {
      window.removeEventListener('resize', clamp);
      window.removeEventListener('scroll', clamp, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        wrapRef.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span className="help-tip-wrap" ref={wrapRef}>
      <button
        type="button"
        className="help-tip-btn"
        aria-label={`Explain ${label}`}
        aria-expanded={open}
        aria-controls={open ? tipId : undefined}
        aria-describedby={open ? tipId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <HelpCircle size={15} aria-hidden="true" />
      </button>
      {open && (
        <span
          ref={tipRef}
          id={tipId}
          role="tooltip"
          className={`help-tip-popover${placeBelow ? ' is-below' : ''}`}
          style={{ transform: `translateX(calc(-50% + ${shiftX}px))` }}
        >
          {text}
        </span>
      )}
    </span>
  );
}
