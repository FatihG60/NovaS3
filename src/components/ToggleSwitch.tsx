interface ToggleSwitchProps {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  className?: string;
}

export function ToggleSwitch({
  label,
  checked,
  onChange,
  className = "py-1.5",
}: ToggleSwitchProps) {
  return (
    <label className={`flex items-center justify-between gap-2 cursor-pointer group ${className}`}>
      <span className="text-[#EEF0F4] group-hover:text-white transition-colors">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative w-8 h-[18px] rounded-full transition-colors duration-150 cursor-pointer shrink-0 ${
          checked ? "bg-[#3B82F6]" : "bg-[#242A3A]"
        }`}
      >
        <span
          className={`absolute top-[2px] left-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-transform duration-150 ${
            checked ? "translate-x-[14px]" : "translate-x-0"
          }`}
        />
      </button>
    </label>
  );
}
