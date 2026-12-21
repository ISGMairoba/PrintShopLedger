import { useId, useState } from 'react';
import CurrencyInput from './CurrencyInput';
import DialogActions from './DialogActions';
import Modal from './Modal';
import SearchSelect from './SearchSelect';
import { TemplateInputs, tryTemplate } from './TemplateFields';
import { money } from './domain.mjs';
import { checkoutServices, partnerEligible } from './partner-prices.mjs';
import { editableInputs, templateDefaults, valueLabel } from './pricing-templates.mjs';
import { walkInCustomer } from './quick-sale.mjs';
import { currency } from './screen-money';
import type { Ledger, PartnerPrice, Service } from './types';

type Props = {
  ledger: Ledger;
  manager: boolean;
  disabled: boolean;
  save: (kind: string, data: Record<string, unknown>) => Promise<void>;
};

export default function PartnerPrices({ ledger, manager, disabled, save }: Props) {
  const [editing, edit] = useState<PartnerPrice | null | undefined>();
  const [error, report] = useState('');
  const prices = (ledger.partnerPrices ?? []).filter((p) => !p.ended);
  const open = (price: PartnerPrice | null) => {
    report('');
    edit(price);
  };
  return (
    <>
      <div className="section-heading">
        <h3>Fixed prices</h3>
        {manager && (
          <button type="button" disabled={disabled} onClick={() => open(null)}>
            Add partner price
          </button>
        )}
      </div>
      <p className="muted">
        These unit prices apply at checkout for the selected customer. Template options must match. Quantity
        can change.
      </p>
      <div className="card-grid">
        {prices.map((p) => {
          const template = ledger.pricing?.templates.find((t) => t.id === p.serviceId);
          const service = ledger.services.find((s) => s.id === p.serviceId);
          const details =
            template?.variables
              .filter((v) => v.key !== 'quantity')
              .map((v) => v.label + ' · ' + valueLabel(v, p.inputs[v.key])) ?? [];
          return (
            <article key={p.id}>
              <strong>
                {ledger.customers.find((c) => c.id === p.customerId)?.name} ·{' '}
                {template?.name ?? service?.description ?? 'Unavailable item'}
              </strong>
              <p>{currency(p.price)} per unit</p>
              {details.length > 0 && <p className="muted">{details.join(' · ')}</p>}
              {Object.values(p.variantPicks).map((id, i) => (
                <p key={i}>{ledger.services.find((s) => s.id === id)?.description ?? id}</p>
              ))}
              {!partnerEligible(ledger, p.customerId) && (
                <p>Paused until this customer has a stock agreement.</p>
              )}
              {manager && (
                <button type="button" className="secondary" disabled={disabled} onClick={() => open(p)}>
                  Edit price
                </button>
              )}
            </article>
          );
        })}
      </div>
      {editing !== undefined && (
        <PriceDialog
          ledger={ledger}
          current={editing}
          busy={disabled}
          error={error}
          close={() => edit(undefined)}
          submit={async (data) => {
            report('');
            try {
              await save('partner.price_saved', data);
              edit(undefined);
            } catch (e) {
              report(e instanceof Error ? e.message : String(e));
            }
          }}
        />
      )}
    </>
  );
}

function PriceDialog({
  ledger,
  current,
  busy,
  error,
  close,
  submit,
}: {
  ledger: Ledger;
  current: PartnerPrice | null;
  busy: boolean;
  error: string;
  close: () => void;
  submit: (data: Record<string, unknown>) => Promise<void>;
}) {
  const form = useId();
  const [customer, setCustomer] = useState(current?.customerId ?? '');
  const [item, setItem] = useState(current?.serviceId ?? '');
  const [inputs, setInputs] = useState<Record<string, string | number>>(() => editableInputs(current));
  const [price, setPrice] = useState(current ? (current.price / 100).toFixed(2) : '');
  const [ending, end] = useState(false);
  const templates = ledger.pricing?.enabled ? ledger.pricing.templates.filter((t) => !t.archived) : [];
  const services: Service[] = checkoutServices(ledger);
  const template = templates.find((t) => t.id === item);
  const service = services.find((s) => s.id === item);
  const check = template
    ? tryTemplate(
        ledger,
        template,
        inputs,
        template.variables.find((v) => v.key === 'quantity')?.default ?? 1,
      )
    : null;
  const snapshot = check?.quote?.templateSnapshot;
  const eligible = partnerEligible(ledger, customer);
  const walkIn = walkInCustomer(ledger);
  return (
    <Modal
      title={current ? 'Edit partner price' : 'Add partner price'}
      busy={busy}
      onClose={close}
      footer={
        <DialogActions busy={busy} form={form} onCancel={close}>
          {ending ? 'End price' : 'Save price'}
        </DialogActions>
      }
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <form
        className="form-grid"
        id={form}
        onSubmit={(e) => {
          e.preventDefault();
          if (ending && current)
            return void submit({ ...current, baseVersion: current.version, ended: true });
          if (!eligible || (!service && !snapshot)) return;
          void submit({
            id: current?.id ?? crypto.randomUUID(),
            baseVersion: current?.version ?? 0,
            customerId: customer,
            serviceId: item,
            template: !!template,
            inputs: snapshot?.inputs ?? {},
            variantPicks: snapshot?.variantPicks ?? {},
            price: money(price),
          });
        }}
      >
        {current && (
          <label className="check-label">
            <input type="checkbox" checked={ending} onChange={(e) => end(e.target.checked)} />
            End this price and return to normal pricing
          </label>
        )}
        {!ending && (
          <>
            <label>
              Partner
              <SearchSelect
                label="Partner"
                value={customer}
                required
                disabled={!!current}
                placeholder="Choose a customer"
                onChange={setCustomer}
                options={ledger.customers
                  .filter((c) => !c.archived && c.id !== walkIn?.id)
                  .map((c) => ({ value: c.id, label: [c.name, c.phone].filter(Boolean).join(' · ') }))}
              />
            </label>
            {customer && !eligible && (
              <p role="alert">
                Add a stock agreement for this customer first, as required by Business Settings.
              </p>
            )}
            <label>
              Item
              <SearchSelect
                label="Item"
                required
                value={item}
                disabled={!!current}
                placeholder="Choose a template or service"
                options={[
                  ...templates.map((t) => ({ value: t.id, label: t.name, group: 'Pricing templates' })),
                  ...services.map((s) => ({ value: s.id, label: s.description, group: 'Services' })),
                ]}
                onChange={(id) => {
                  setItem(id);
                  const t = templates.find((x) => x.id === id);
                  setInputs(t ? templateDefaults(t) : {});
                }}
              />
            </label>
            {template && (
              <TemplateInputs
                ledger={ledger}
                template={template}
                value={inputs}
                onChange={setInputs}
                error={check?.error}
                errorField={check?.field}
              />
            )}
            {check?.error && <p role="alert">{check.error}</p>}
            {item && !template && !service && <p role="alert">This item is unavailable.</p>}
            <label>
              Fixed price per unit (₦)
              <CurrencyInput required value={price} onValueChange={setPrice} />
            </label>
            {service && ledger.materials.some((m) => m.id === service.materialId && m.requireSize) && (
              <small>The unit price is multiplied by width, height and quantity.</small>
            )}
          </>
        )}
      </form>
    </Modal>
  );
}
