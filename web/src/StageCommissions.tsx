import { useState } from 'react';
import { useBusinessOptions } from './BusinessOptionsContext';
import { useWords } from './Words';
import { useTeam } from './TeamContext';
import SearchSelect from './SearchSelect';
import CurrencyInput from './CurrencyInput';
import { itemSteps, stepsWorkflow } from './workflow-steps.mjs';
import { termsEvent } from './team.mjs';
import { money } from './domain.mjs';
import { checkoutServices } from './partner-prices.mjs';
import type { StageRate, TeamEvent } from './types';

export default function StageCommissions() {
  const team = useTeam();
  const options = useBusinessOptions();
  const { stage } = useWords();
  const [id, choose] = useState('');
  const [message, report] = useState('');
  if (!team || !team.settings.commission || team.actor.level < team.settings.termsRank) return null;
  const { ledger, actor, busy } = team;
  const services = checkoutServices(ledger);
  const templates = ledger.pricing?.enabled ? ledger.pricing.templates.filter((t) => !t.archived) : [];
  const service = services.find((s) => s.id === id);
  const template = templates.find((t) => t.id === id);
  const stages: string[] = stepsWorkflow(
    itemSteps(options, template?.production ?? service?.production, service?.shelfItem ? 'shelf' : 'service'),
  ).stages.slice(1, -1);
  const saved = ledger.teamTerms?.find((t) => t.id === id);
  return (
    <details className="stage-commissions">
      <summary>Stage commissions</summary>
      <p>
        Set the team’s share for a service or template. The amount is divided by recorded work shares. Vendor
        costs are entered separately.
      </p>
      <label>
        Service or template
        <SearchSelect
          label="Service or template"
          value={id}
          disabled={busy}
          placeholder="Choose an item"
          options={[
            ...templates.map((t) => ({ value: t.id, label: t.name, group: 'Templates' })),
            ...services.map((s) => ({ value: s.id, label: s.description, group: 'Services' })),
          ]}
          onChange={(next) => {
            choose(next);
            report('');
          }}
        />
      </label>
      {(service || template) && (
        <form
          key={id + ':' + (saved?.version ?? 0)}
          className="form-grid"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            try {
              const rates: Record<string, StageRate> = Object.create(null);
              stages.forEach((name, i) => {
                const raw = String(f.get('rate' + i) ?? '').trim();
                if (raw)
                  rates[name] = {
                    amount: money(raw),
                    basis: f.get('basis' + i) === 'unit' ? 'unit' : 'stage',
                  };
              });
              const event = termsEvent(ledger, id, null, actor);
              await team.save([{ ...event, data: { ...event.data, stageRates: rates } } as TeamEvent]);
              report('Stage commissions saved.');
            } catch (err) {
              report(err instanceof Error ? err.message : String(err));
            }
          }}
        >
          <p className="muted">
            Applies to new work records on completed jobs. Leave a stage blank to use personal terms. Enter
            zero to pay no work commission for that stage. Sales commission stays separate.
          </p>
          {stages.map((name, i) => {
            const rate = saved?.stageRates?.[name];
            return (
              <div className="stage-rate-row" key={name}>
                <label>
                  {stage(name)} (₦)
                  <CurrencyInput
                    name={'rate' + i}
                    aria-label={stage(name) + ' commission'}
                    defaultValue={rate ? (rate.amount / 100).toFixed(2) : ''}
                    placeholder="Personal terms"
                  />
                </label>
                <label>
                  Calculate
                  <select
                    aria-label={stage(name) + ' basis'}
                    name={'basis' + i}
                    defaultValue={rate?.basis ?? 'stage'}
                  >
                    <option value="stage">Whole stage</option>
                    <option value="unit">Per unit</option>
                  </select>
                </label>
              </div>
            );
          })}
          <button disabled={busy}>Save stage commissions</button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
