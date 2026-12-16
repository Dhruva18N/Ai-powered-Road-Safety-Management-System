import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react';

export const RV_EASE = [0.22, 1, 0.36, 1] as const;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface CountUpNumberProps {
  value: number;
  decimals?: number;
  durationMs?: number;
  prefix?: string;
  suffix?: string;
  formatter?: (num: number) => string;
}

/**
 * Animates a KPI number smoothly once on initial mount (0 -> target),
 * then updates cleanly on subsequent filter/data changes without replaying from 0.
 */
export function CountUpNumber({
  value,
  decimals = 0,
  durationMs = 520,
  prefix = '',
  suffix = '',
  formatter,
}: CountUpNumberProps) {
  const hasAnimatedRef = useRef(false);
  const [displayValue, setDisplayValue] = useState<number>(() =>
    prefersReducedMotion() ? value : 0,
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      hasAnimatedRef.current = true;
      setDisplayValue(value);
      return;
    }

    if (hasAnimatedRef.current) {
      setDisplayValue(value);
      return;
    }

    hasAnimatedRef.current = true;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(value * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplayValue(value);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, durationMs]);

  const rounded =
    decimals > 0
      ? Number(displayValue.toFixed(decimals))
      : Math.round(displayValue);
  const formatted = formatter
    ? formatter(rounded)
    : decimals > 0
      ? rounded.toFixed(decimals)
      : String(rounded);

  return (
    <>
      {prefix}
      {formatted}
      {suffix}
    </>
  );
}

interface SmoothImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  fadeDurationClass?: string;
}

/**
 * Smoothly fades images in on load while preserving exact dimensions and layout.
 */
export function SmoothImage({
  className = '',
  onLoad,
  src,
  fadeDurationClass = 'duration-200',
  ...rest
}: SmoothImageProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [src]);

  return (
    <img
      ref={imgRef}
      src={src}
      onLoad={(e) => {
        setLoaded(true);
        if (onLoad) onLoad(e);
      }}
      className={`${className} transition-opacity ${fadeDurationClass} ease-out ${
        loaded ? 'opacity-100' : 'opacity-0'
      }`}
      {...rest}
    />
  );
}
