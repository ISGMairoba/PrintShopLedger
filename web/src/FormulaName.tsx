import { useId } from 'react';
import Icon from './Icon';
import type { Service } from './types';
import { suggestCostKey } from './pricing-templates.mjs';
import { formulaNameProblem, templatesUsing, typedFormulaName } from './formula-names.mjs';

type Templates = { name: string; archived?: boolean }[];
type FieldProps = {
  /** The item's name now, for the suggestion. */
  itemName: string;
  value: string;
  onChange: (next: string) => void;
  services: Service[];
  templates?: Templates;
  /** The item being edited, and the formula name it has now. */
  ownId?: string;
  was?: string;
  /** Names given to the other new items on this form. */
  taken?: string[];
  /** A templates-only item: it needs a name, and has no selling price. */
  privateItem?: boolean;
  label?: string;
};

/** One item's formula name: typed, or the suggestion taken with one press. */
export function FormulaNameField({
  itemName,
  value,
  onChange,
  services,
  templates = [],
  ownId = '',
  was = '',
  taken = [],
  privateItem = false,
  label = 'Formula name',
}: FieldProps) {
  const problemId = useId();
  const used = templatesUsing(templates, was);
  const problem = formulaNameProblem(value, { services, templates, ownId, was, taken });
  const suggestion = itemName.trim()
    ? suggestCostKey(itemName, [...services, ...taken.map((key) => ({ id: key, costing: { key } }))], ownId)
    : '';
  return (
    <div className="formula-name">
      <label>
        {label}
        <input
          aria-label={label}
          value={value}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          maxLength={40}
          required={privateItem}
          readOnly={used.length > 0}
          placeholder={suggestion || undefined}
          aria-invalid={!!problem}
          aria-describedby={problem ? problemId : undefined}
          onChange={(e) => onChange(typedFormulaName(e.target.value))}
        />
      </label>
      {!used.length && suggestion && value !== suggestion && (
        <button type="button" className="secondary" onClick={() => onChange(suggestion)}>
          <Icon name="add" /> Use {suggestion}
        </button>
      )}
      {problem && (
        <p className="danger-text" id={problemId} role="alert">
          {problem}
        </p>
      )}
      {used.length > 0 && (
        <small>
          Used by {used.map((t) => t.name).join(', ')}, so it can't be changed here. Change the formulas there
          first.
        </small>
      )}
      {value && !problem && (
        <small>
          In formulas, <code>{value}</code> is its cost
          {privateItem ? (
            ''
          ) : (
            <>
              {' '}
              and <code>{value}_price</code> its selling price
            </>
          )}
          .
        </small>
      )}
    </div>
  );
}

/** The Pricing Templates section of a product or service: separate from its cost. */
export default function FormulaNameSection(props: FieldProps) {
  const used = templatesUsing(props.templates, props.was ?? '');
  const summary = props.value
    ? `${props.value}${used.length ? ` · used by ${used.length} template${used.length === 1 ? '' : 's'}` : ''}`
    : 'No formula name';
  return (
    <details className="item-section">
      <summary>
        <strong>Pricing Templates</strong>
        <small>{summary}</small>
      </summary>
      <p className="muted">{sectionHelp}</p>
      <FormulaNameField {...props} />
    </details>
  );
}
export const sectionHelp =
  'Give it a formula name to use it in pricing formulas. It works with or without a cost, and renaming the item does not change it.';
