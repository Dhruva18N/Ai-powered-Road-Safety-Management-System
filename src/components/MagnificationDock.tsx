import React, { Children, cloneElement, useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  type MotionValue,
  type SpringOptions,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'motion/react';

export type DockItemData = {
  icon: React.ReactNode;
  label: React.ReactNode;
  onClick: () => void;
  className?: string;
  active?: boolean;
  badgeCount?: number | string;
  disabled?: boolean;
};

export type MagnificationDockProps = {
  items: DockItemData[];
  className?: string;
  distance?: number;
  panelHeight?: number;
  baseItemSize?: number;
  dockHeight?: number;
  magnification?: number;
  spring?: SpringOptions;
  ariaLabel?: string;
};

type DockItemProps = {
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
  mouseX: MotionValue<number>;
  spring: SpringOptions;
  distance: number;
  baseItemSize: number;
  magnification: number;
  active?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  reduceMotion: boolean;
};

function DockItem({
  children,
  className = '',
  onClick,
  mouseX,
  spring,
  distance,
  magnification,
  baseItemSize,
  active = false,
  disabled = false,
  ariaLabel,
  reduceMotion,
}: DockItemProps) {
  const ref = useRef<HTMLDivElement>(null);
  const isHovered = useMotionValue(0);

  const mouseDistance = useTransform(mouseX, (val) => {
    if (reduceMotion || val === Infinity) return Infinity;
    const rect = ref.current?.getBoundingClientRect() ?? {
      x: 0,
      width: baseItemSize,
    };
    return val - rect.x - baseItemSize / 2;
  });

  const targetSize = useTransform(
    mouseDistance,
    [-distance, 0, distance],
    [baseItemSize, reduceMotion ? baseItemSize : magnification, baseItemSize],
  );

  const size = useSpring(targetSize, spring);

  const handleActivate = () => {
    if (disabled) return;
    onClick?.();
  };

  return (
    <motion.div
      ref={ref}
      style={{
        width: reduceMotion ? baseItemSize : size,
        height: reduceMotion ? baseItemSize : size,
      }}
      onHoverStart={() => {
        if (!disabled) isHovered.set(1);
      }}
      onHoverEnd={() => isHovered.set(0)}
      onFocus={() => {
        if (!disabled) isHovered.set(1);
      }}
      onBlur={() => isHovered.set(0)}
      onClick={handleActivate}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick?.();
        }
      }}
      className={`rv-no-press relative inline-flex items-center justify-center rounded-full border transition-colors cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-[#0A844E] focus-visible:outline-offset-2 ${
        active
          ? 'bg-[#030303] text-[#72E3AD] border-[#030303] ring-2 ring-[#72E3AD]/55 shadow-sm'
          : 'bg-[#FDFDFD] text-[#464646] border-black/14 hover:border-black/35 hover:text-[#030303] shadow-[0_2px_8px_-4px_rgba(3,3,3,0.14)]'
      } ${disabled ? 'opacity-50 pointer-events-none' : ''} ${className}`}
      tabIndex={disabled ? -1 : 0}
      role="button"
      aria-label={ariaLabel}
      aria-current={active ? 'page' : undefined}
      aria-disabled={disabled || undefined}
    >
      {Children.map(children, (child) =>
        React.isValidElement(child)
          ? cloneElement(child as React.ReactElement<{ isHovered?: MotionValue<number> }>, {
              isHovered,
            })
          : child,
      )}
      {active && (
        <span
          aria-hidden="true"
          className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#3FCF8E]"
        />
      )}
    </motion.div>
  );
}

type DockLabelProps = {
  className?: string;
  children: React.ReactNode;
  isHovered?: MotionValue<number>;
};

function DockLabel({ children, className = '', isHovered }: DockLabelProps) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (!isHovered) return;
    const unsubscribe = isHovered.on('change', (latest) => {
      setIsVisible(latest === 1);
    });
    return () => unsubscribe();
  }, [isHovered]);

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, y: 2, scale: 0.96 }}
          animate={{ opacity: 1, y: -10, scale: 1 }}
          exit={{ opacity: 0, y: 2, scale: 0.96 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className={`${className} pointer-events-none absolute -top-7 left-1/2 w-max whitespace-nowrap rounded-[6px] border border-black/20 bg-[#030303] px-2.5 py-1 text-[11px] font-display font-medium text-white shadow-md z-50`}
          role="tooltip"
          style={{ x: '-50%' }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

type DockIconProps = {
  className?: string;
  children: React.ReactNode;
};

function DockIcon({ children, className = '' }: DockIconProps) {
  return <div className={`flex items-center justify-center ${className}`}>{children}</div>;
}

export function MagnificationDock({
  items,
  className = '',
  spring = { mass: 0.1, stiffness: 150, damping: 12 },
  magnification = 62,
  distance = 200,
  panelHeight = 58,
  baseItemSize = 42,
  ariaLabel = 'Quick navigation dock',
}: MagnificationDockProps) {
  const mouseX = useMotionValue(Infinity);
  const reduceMotion = Boolean(useReducedMotion());

  return (
    <div
      style={{ height: panelHeight }}
      className="mx-auto flex max-w-full items-end justify-center overflow-visible"
    >
      <motion.div
        onPointerMove={(e) => {
          if (e.pointerType === 'touch') return;
          mouseX.set(e.clientX);
        }}
        onPointerLeave={() => {
          mouseX.set(Infinity);
        }}
        className={`${className} flex items-end w-fit max-w-[calc(100vw-1.5rem)] gap-2 sm:gap-3 rounded-2xl border border-black/15 bg-white/95 backdrop-blur-md px-3 pb-2 pt-1.5 shadow-[0_10px_30px_-12px_rgba(3,3,3,0.22)] overflow-visible`}
        style={{ height: panelHeight }}
        role="toolbar"
        aria-label={ariaLabel}
      >
        {items.map((item, index) => (
          <DockItem
            key={typeof item.label === 'string' ? `${item.label}-${index}` : index}
            onClick={item.onClick}
            className={item.className}
            mouseX={mouseX}
            spring={spring}
            distance={distance}
            magnification={magnification}
            baseItemSize={baseItemSize}
            active={item.active}
            disabled={item.disabled}
            ariaLabel={typeof item.label === 'string' ? item.label : undefined}
            reduceMotion={reduceMotion}
          >
            <DockIcon>
              {item.icon}
              {item.badgeCount !== undefined && Number(item.badgeCount) > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#FA5D19] text-white text-[10px] font-mono font-semibold flex items-center justify-center border border-white">
                  {item.badgeCount}
                </span>
              )}
            </DockIcon>
            <DockLabel>{item.label}</DockLabel>
          </DockItem>
        ))}
      </motion.div>
    </div>
  );
}

export default MagnificationDock;
