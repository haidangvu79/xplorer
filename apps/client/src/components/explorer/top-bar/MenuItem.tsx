import React from 'react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useTopBarSlots } from '@/contexts/TopBarSlotsContext';

interface MenuItemProps {
  icon?: React.ReactNode;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Shows a check mark and announces the state. */
  checked?: boolean;
  danger?: boolean;
}

const ROW =
  'flex w-full items-center gap-2.5 rounded px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-xp-surface-light focus-visible:bg-xp-surface-light disabled:pointer-events-none disabled:opacity-40';

export const MenuItem = ({ icon, label, onSelect, disabled, checked, danger }: MenuItemProps) => {
  const slots = useTopBarSlots();
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => {
        slots?.setMenuOpen(false);
        onSelect();
      }}
      className={`${ROW} ${danger ? 'text-xp-red' : 'text-xp-text'}`}
    >
      <span className={`flex w-4 justify-center ${danger ? '' : 'text-xp-text-secondary'}`}>
        {icon}
      </span>
      <span className="flex-1 truncate">{label}</span>
      {checked && <Check size={13} />}
    </button>
  );
};

export const MenuSeparator = () => <div role="separator" className="my-1 h-px bg-xp-border" />;

/** A group that opens in place, to keep the menu short. */
export const MenuGroup = ({
  icon,
  label,
  open,
  onToggle,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) => (
  <>
    <button
      type="button"
      role="menuitem"
      aria-expanded={open}
      onClick={onToggle}
      className={`${ROW} text-xp-text`}
    >
      <span className="flex w-4 justify-center text-xp-text-secondary">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </button>
    {open && (
      <div role="group" aria-label={label} className="pl-4">
        {children}
      </div>
    )}
  </>
);
