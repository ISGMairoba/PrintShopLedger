// Custom (build a price), plans/custom-service.md: a one-time template built for one job at a
// sale or quotation, from scratch or copied from a saved template (which is never changed). The job
// keeps it in its snapshot like any template job; Save as a template keeps it for next time.
import { createContext, useContext, useState } from 'react';
import Icon from './Icon';
import Modal from './Modal';
import TemplateEditor from './PricingTemplatesEditor';
import { useWords } from './Words';
import { customTemplateFrom } from './pricing-templates.mjs';
import type { Ledger, PricingTemplate } from './types';

/** The item list's value for "Custom (build a price)". */
export const CUSTOM_PRICE = '__custom-price__';

export type CustomPriceAccess = {
  /** May build a custom price (Business Settings → Pricing templates: who may build). */
  canBuild: boolean;
  /** Keeps a custom price as a saved template (people who may change templates). */
  saveAsTemplate?: (template: PricingTemplate) => Promise<string>;
};
const CustomPriceContext = createContext<CustomPriceAccess>({ canBuild: false });
export const CustomPriceProvider = CustomPriceContext.Provider;
export const useCustomPrice = () => useContext(CustomPriceContext);

/** The item list entry, first among the templates. */
export const customPriceOption = (group?: string) => ({
  value: CUSTOM_PRICE,
  label: 'Custom (build a price) — a one-time template for this job',
  group,
});

/**
 * Build a custom price: choose how to start (from scratch, or a copy of a saved template), then the
 * template builder. editing: the line's custom price, to change it.
 */
export function CustomPriceDialog({
  ledger,
  editing,
  onUse,
  onClose,
}: {
  ledger: Ledger;
  editing?: PricingTemplate;
  onUse: (template: PricingTemplate) => void;
  onClose: () => void;
}) {
  const { w } = useWords();
  const saved = (ledger.pricing?.templates ?? []).filter((t) => !t.archived);
  const [from, setFrom] = useState('');
  const [draft, setDraft] = useState<PricingTemplate | null>(editing ?? null);
  if (draft)
    return (
      <TemplateEditor
        key={draft.id}
        initial={draft}
        ledger={ledger}
        busy={false}
        title={w('Custom price for this job')}
        saveLabel={w('Use for this job')}
        onClose={onClose}
        onSave={async (template) => {
          onUse({ ...template, custom: true });
          onClose();
        }}
      />
    );
  return (
    <Modal
      title={w('Custom price')}
      onClose={onClose}
      footer={
        <div className="dialog-action-buttons">
          <button type="button" className="secondary" onClick={onClose}>
            <Icon name="close" /> Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              setDraft(
                customTemplateFrom(from ? saved.find((t) => t.id === from) : undefined) as PricingTemplate,
              )
            }
          >
            <Icon name="next" /> {from ? 'Copy and change it' : 'Start from scratch'}
          </button>
        </div>
      }
    >
      <p className="muted">
        {w(
          'Work out the price for this one job with the template builder: inputs, materials, costs and margin. It is kept with the job, not added to your saved templates.',
        )}
      </p>
      <label>
        Start from
        <select aria-label="Start from" value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Nothing (start from scratch)</option>
          {saved.map((t) => (
            <option key={t.id} value={t.id}>
              A copy of {t.name}
            </option>
          ))}
        </select>
      </label>
      {from && <p className="muted">The saved template stays as it is; only this job uses your changes.</p>}
    </Modal>
  );
}

/** On a line with a custom price: what it is, Change, and Save as a template. */
export function CustomPriceLine({
  template,
  onEdit,
}: {
  template: PricingTemplate;
  onEdit: () => void;
}) {
  const access = useCustomPrice();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  return (
    <div className="custom-price-line">
      <span>
        <span className="badge">Custom price</span> {template.name}
      </span>{' '}
      {access.canBuild && (
        <button type="button" className="text-button" data-opens-dialog onClick={onEdit}>
          <Icon name="edit" /> Change the price
        </button>
      )}
      {access.saveAsTemplate && !saved && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              setSaved(await access.saveAsTemplate!(template));
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : String(cause));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Icon name="save" /> Save as a template
        </button>
      )}
      {error && (
        <span className="notice" role="alert">
          {error}
        </span>
      )}
      {saved && (
        <span className="success" role="status">
          {saved}
        </span>
      )}
    </div>
  );
}
