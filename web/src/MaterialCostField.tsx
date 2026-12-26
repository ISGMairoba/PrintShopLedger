import type { ReactNode } from 'react';
import CurrencyInput from './CurrencyInput';

/** A material's own cost price: what was paid, and for how many units (kept exactly). */
export default function MaterialCostField({
  label,
  unit,
  amount,
  per,
  onChange,
  help,
}: {
  label: string;
  unit: string;
  amount: string;
  per: string;
  onChange: (next: { amount: string; per: string }) => void;
  help: ReactNode;
}) {
  return (
    <div className="form-grid hint-grid">
      <label>
        {label} (₦, optional)
        <CurrencyInput
          aria-label={label}
          value={amount}
          onValueChange={(value) => onChange({ amount: value, per })}
        />
        <small>{help}</small>
      </label>
      <label>
        For how many ({unit})
        <input
          aria-label={`${label} for how many units`}
          type="number"
          min="0.001"
          step="0.001"
          value={per}
          onChange={(e) => onChange({ amount, per: e.target.value })}
        />
        <small>e.g. ₦5,000 for 500: enter 500. Kept exactly.</small>
      </label>
    </div>
  );
}
