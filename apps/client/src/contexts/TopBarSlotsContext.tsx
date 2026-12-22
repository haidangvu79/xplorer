import React, { createContext, useContext, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * The window has one top bar, but the address, view and file actions belong to
 * a pane. The active pane renders them into these places in the top bar.
 */
type SlotName = 'address' | 'view' | 'menu';

interface TopBarSlots {
  elements: Record<SlotName, HTMLElement | null>;
  setAddress: (el: HTMLElement | null) => void;
  setView: (el: HTMLElement | null) => void;
  setMenu: (el: HTMLElement | null) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
}

const NO_ELEMENTS: TopBarSlots['elements'] = { address: null, view: null, menu: null };

const TopBarSlotsContext = createContext<TopBarSlots | null>(null);

export const useTopBarSlots = (): TopBarSlots | null => useContext(TopBarSlotsContext);

export const TopBarSlotsProvider = ({ children }: { children: React.ReactNode }) => {
  const [address, setAddress] = useState<HTMLElement | null>(null);
  const [view, setView] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const value = useMemo(
    () => ({
      elements: { address, view, menu },
      setAddress,
      setView,
      setMenu,
      menuOpen,
      setMenuOpen,
    }),
    [address, view, menu, menuOpen],
  );
  return <TopBarSlotsContext.Provider value={value}>{children}</TopBarSlotsContext.Provider>;
};

/** Wraps a pane, so that only the active one fills the top bar. */
export const PaneSlots = ({
  isActive,
  children,
}: {
  isActive: boolean;
  children: React.ReactNode;
}) => {
  const slots = useTopBarSlots();
  const value = useMemo(
    () => (slots && !isActive ? { ...slots, elements: NO_ELEMENTS } : slots),
    [slots, isActive],
  );
  return <TopBarSlotsContext.Provider value={value}>{children}</TopBarSlotsContext.Provider>;
};

/** Renders `children` in the top bar, or in place where there is no top bar. */
export const TopBarSlot = ({ name, children }: { name: SlotName; children: React.ReactNode }) => {
  const slots = useTopBarSlots();
  if (!slots) return <>{children}</>;
  const target = slots.elements[name];
  return target ? createPortal(children, target) : null;
};
