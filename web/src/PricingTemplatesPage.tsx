import { FormulaNameField } from './FormulaName';
import { formulaNameProblem } from './formula-names.mjs';
import { maskAmounts } from './screen-money';
import { money } from './domain.mjs';
import { currency } from './screen-money';
import ResponsiveTable from './ResponsiveTable';
import SearchSelect from './SearchSelect';
import CostImportDialog, { type ImportedCosts } from './CostImportDialog';
import { readCostFile, MAX_COST_FILE_BYTES } from './cost-transfer.mjs';
import { TemplateExportDialog, TemplateImportDialog, type TemplatePackage } from './TemplateTransfer';
import { MAX_TEMPLATE_FILE_BYTES, readTemplateFile } from './template-transfer.mjs';
import { useEffect, useRef, useId, useState, type FormEvent } from 'react';
import TemplateEditor from './PricingTemplatesEditor';
import Modal from './Modal';
import DialogActions from './DialogActions';
import Icon from './Icon';
import ToolbarActions from './ToolbarActions';
import { useTemplateAudit } from './TemplateFields';
import CurrencyInput from './CurrencyInput';
import type { Ledger, PricingTemplate, Service, ServiceEvent } from './types';
import type { Branding } from './useBusinessBranding';
import { useFeedbackMessage, FeedbackBanner } from './Feedback';
import {
  consumptionUnit,
  itemTemplateCost,
  hasCost,
  newTemplate,
  suggestCostKey,
  templateProblem,
  validCosting,
} from './pricing-templates.mjs';
import { useWords } from './Words';
import { ownBasis } from './item-cost.mjs';
import { alphabetical } from './alphabetical.mjs';

export default function PricingTemplatesPage({
  settings,
  version,
  ledger,
  ready,
  online,
  demo,
  actor,
  onSave,
  onReload,
  onSaveService,
  onSaveCosts,
  canManage,
  canEditCosts,
  editBlock = () => '',
  templates = settings.pricing.templates,
  inherited,
  catalogueLabel,
}: {
  settings: Branding;
  version: number;
  ledger: Ledger;
  ready: boolean;
  online: boolean;
  demo: boolean;
  actor: { id: string; label: string };
  onSave: (settings: Branding, version: number) => Promise<unknown>;
  onReload: () => Promise<void>;
  onSaveService: (event: ServiceEvent) => Promise<void>;
  onSaveCosts: (events: ServiceEvent[]) => Promise<void>;
  /** May build and change templates (Business Settings access). */
  canManage: boolean;
  /** Every pricing template (each branch's too), to say which use a formula name. */
  templates?: { name: string; archived?: boolean }[];
  /** May add private costs (catalogue editing). */
  canEditCosts: boolean;
  /** Why this person can't change an item here ('' when they can). */
  editBlock?: (service: Service) => string;
  inherited?: boolean;
  catalogueLabel?: string;
}) {
  const { w } = useWords();
  const fileInput = useRef<HTMLInputElement>(null);
  const costsInput = useRef<HTMLInputElement>(null);
  const costFormId = useId();
  const [costImport, setCostImport] = useState<ImportedCosts | null>(null);
  const [importing, setImporting] = useState<TemplatePackage | null>(null);
  const [exporting, setExporting] = useState<{ templates: PricingTemplate[]; share: boolean } | null>(null);
  const [editing, setEditing] = useState<PricingTemplate | null>(null);
  const [adding, setAdding] = useState(false);
  // A private cost being changed (Costs tab → Edit); the add form is reused.
  const [editingCost, setEditingCost] = useState<Service | null>(null);
  const closeCostEditor = () => {
    setAdding(false);
    setEditingCost(null);
  };
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [tag, setTag] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'category' | 'recent'>('name');
  const [costQuery, setCostQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  // Filter opens a second row: category, Show archived and Sort by.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = (category ? 1 : 0) + (tag ? 1 : 0) + (showArchived ? 1 : 0);
  const [message, setMessage, tone] = useFeedbackMessage('success');
  const [costKey, setCostKey] = useState('');
  const [costName, setCostName] = useState('');
  // Costs are shown to the ranks allowed to see template costs, and to template managers.
  const canSeeCosts = useTemplateAudit() || canManage;
  const tabs = [
    ...(canManage ? [['templates', 'Templates']] : []),
    ...(canSeeCosts ? [['costs', 'Costs']] : []),
  ];
  const [selectedTab, setTab] = useState(canManage ? 'templates' : 'costs');
  const tab = tabs.some(([key]) => key === selectedTab) ? selectedTab : (tabs[0]?.[0] ?? '');
  const canSave = ready && (demo || online) && !busy && !(inherited && tab === 'templates');
  const pricing = settings.pricing;
  useEffect(() => {
    if (!online && !demo && canManage && tab === 'templates')
      setMessage('Connect to save pricing templates.', 'error');
  }, [online, demo, canManage, tab, setMessage]);
  async function saveTemplates(templates: PricingTemplate[], done: string) {
    setBusy(true);
    setMessage('');
    try {
      await onSave({ ...settings, pricing: { ...pricing, templates } }, version);
      setMessage(done);
      return true;
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setMessage(text, 'error');
      throw e;
    } finally {
      setBusy(false);
    }
  }
  async function saveOne(t: PricingTemplate) {
    const old = pricing.templates.find((x) => x.id === t.id);
    if (
      pricing.templates.some(
        (x) => x.id !== t.id && !x.archived && x.name.toLowerCase() === t.name.toLowerCase(),
      )
    )
      throw Error('Use a name that no other template has.');
    if (!old && pricing.templates.filter((x) => !x.archived).length >= (pricing.maxTemplates ?? 100))
      throw Error(
        `Your limit is ${pricing.maxTemplates ?? 100} active templates. Archive one or raise the limit in Business Settings.`,
      );
    const next = { ...t, version: old ? old.version + 1 : 1 };
    await saveTemplates(
      old ? pricing.templates.map((x) => (x.id === t.id ? next : x)) : [...pricing.templates, next],
      `${t.name} saved (version ${next.version}).`,
    );
    setEditing(null);
  }
  async function addCost(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    try {
      const description = String(data.get('description')).trim();
      if (!description) throw Error('Enter a name.');
      const key = costKey.trim();
      const problem = formulaNameProblem(key, {
        services: ledger.services,
        templates,
        ownId: editingCost?.id,
        was: editingCost?.costing?.key,
      });
      if (!key) throw Error('Give it a formula name.');
      if (problem) throw Error(problem);
      const materialId = String(data.get('material')) || null;
      const typed = String(data.get('amount')).trim();
      const own = ownBasis(editingCost?.costing);
      if (own && !materialId)
        throw Error(
          `This is costed as material + additional. Change its method on the ${w('Services')} page before removing its material.`,
        );
      if (!typed && !materialId) throw Error('Enter the cost, or link a material to use its cost.');
      const costing = validCosting({
        key,
        ...(typed
          ? {
              amount: money(typed),
              per: Number(data.get('per') || 1),
              unit: String(data.get('unit') ?? ''),
              ...(own ? { basis: 'own' } : {}),
            }
          : {}),
      });
      setBusy(true);
      if (editingCost) {
        const audit = {
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: new Date().toISOString(),
        };
        await onSaveService({
          id: crypto.randomUUID(),
          kind: 'service.updated',
          data: {
            id: editingCost.id,
            baseVersion: editingCost.version,
            description,
            materialId,
            price: editingCost.price,
            shelfItem: editingCost.shelfItem ?? false,
            private: true,
            costing,
            packPrices: editingCost.packPrices ?? [],
            priceTiers: editingCost.priceTiers ?? [],
            ...audit,
          },
        } as ServiceEvent);
        setAdding(false);
        setEditingCost(null);
        setMessage(`${description} saved. Saved orders and quotations keep the cost they were priced with.`);
        return;
      }
      await onSaveService({
        id: crypto.randomUUID(),
        kind: 'service.created',
        data: {
          id: crypto.randomUUID(),
          description,
          materialId,
          price: 0,
          shelfItem: false,
          private: true,
          costing,
          modifiedBy: actor.id,
          modifiedByLabel: actor.label,
          modifiedAt: new Date().toISOString(),
        },
      });
      setAdding(false);
      setMessage(`${description} added. Use ${costing!.key} in formulas.`);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause), 'error');
    } finally {
      setBusy(false);
    }
  }
  async function readImport(file: File | undefined) {
    if (!file || !canManage) return;
    try {
      if (file.size > MAX_TEMPLATE_FILE_BYTES)
        throw Error('Choose a template JSON file no larger than 2 MB.');
      setImporting(readTemplateFile(await file.text()));
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause), 'error');
    }
  }
  const visible = pricing.templates.filter((t) => showArchived || !t.archived);
  const categories = [...new Set(visible.map((t) => t.category || 'General'))].sort((a, b) =>
    a.localeCompare(b),
  );
  const tags = [...new Set(visible.flatMap((t) => t.tags ?? []))].sort((a, b) => a.localeCompare(b));
  // Every category and tag in use (archived too), suggested in the editor.
  const known = {
    categories: [...new Set(pricing.templates.map((t) => t.category).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b),
    ),
    tags: [...new Set(pricing.templates.flatMap((t) => t.tags ?? []))].sort((a, b) => a.localeCompare(b)),
  };
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = visible
    .filter((t) => !category || (t.category || 'General') === category)
    .filter((t) => !tag || (t.tags ?? []).includes(tag))
    .filter((t) => {
      const text = `${t.name} ${t.category} ${(t.tags ?? []).join(' ')} ${t.description}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) =>
      sortBy === 'category'
        ? (a.category || 'General').localeCompare(b.category || 'General') || a.name.localeCompare(b.name)
        : sortBy === 'recent'
          ? b.version - a.version || a.name.localeCompare(b.name)
          : a.name.localeCompare(b.name),
    );
  const costs = ledger.services.filter((s) => !s.archived && s.costing?.key);
  const costWords = costQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shownCosts = alphabetical(
    costs.filter((s) => {
      const text = `${s.description} ${s.costing?.key ?? ''}`.toLowerCase();
      return costWords.every((word) => text.includes(word));
    }),
    (s) => s.description,
  );
  return (
    <section className="panel editor" aria-label="Pricing templates">
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="Import template file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void readImport(file);
        }}
      />
      <input
        ref={costsInput}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label="Import saved costs file"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file || !canEditCosts) return;
          try {
            if (file.size > MAX_COST_FILE_BYTES) throw Error('Choose a cost JSON file no larger than 2 MB.');
            setCostImport(readCostFile(await file.text()));
          } catch (cause) {
            setMessage(cause instanceof Error ? cause.message : String(cause), 'error');
          }
        }}
      />
      <FeedbackBanner message={message} tone={tone} />
      <div className="settings-tabs" role="tablist" aria-label="Pricing templates sections">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'active' : 'secondary'}
            onClick={() => {
              setTab(key);
              setMessage('');
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'templates' && canManage && (
        <>
          {catalogueLabel && (
            <p className="muted">
              {catalogueLabel}
              {inherited && ' · Edit at the source branch or make a copy in Business Settings.'}
            </p>
          )}
          <section className="stats catalogue-stats">
            <article>
              <span>Active templates</span>
              <strong>{pricing.templates.filter((t) => !t.archived).length}</strong>
              <small>Limit {pricing.maxTemplates ?? 100} (Business Settings)</small>
            </article>
          </section>
          <div className="toolbar job-list-toolbar">
            <input
              type="search"
              aria-label="Search templates"
              placeholder="Search name, category or description"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className="secondary job-filter-button"
              aria-expanded={filtersOpen}
              aria-controls="template-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <Icon name="filter" /> Filter
              {activeFilters > 0 && <span className="filter-count">{activeFilters}</span>}
            </button>
            <ToolbarActions
              more={
                <>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!canSave}
                    onClick={() => fileInput.current?.click()}
                  >
                    <Icon name="import" /> Import
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy || !visible.length}
                    onClick={() => setExporting({ templates: visible, share: false })}
                  >
                    <Icon name="export" /> Export {showArchived ? 'all' : 'active'}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void onReload().catch((e) =>
                        setMessage(e instanceof Error ? e.message : String(e), 'error'),
                      )
                    }
                  >
                    <Icon name="sync" /> Reload saved templates
                  </button>
                </>
              }
            >
              <button
                type="button"
                disabled={!canSave}
                onClick={() => setEditing(newTemplate() as PricingTemplate)}
              >
                <Icon name="add" /> New template
              </button>
            </ToolbarActions>
            {filtersOpen && (
              <div
                className="job-filter-row keep-sort"
                id="template-filters"
                role="group"
                aria-label="Filter and sort"
              >
                <label className="job-filter-field">
                  <SearchSelect
                    label="Template category"
                    value={category}
                    onChange={setCategory}
                    pinned={[{ value: '', label: 'All categories' }]}
                    options={categories.map((c) => ({ value: c, label: c }))}
                  />
                </label>
                {tags.length > 0 && (
                  <label className="job-filter-field">
                    <SearchSelect
                      label="Template tag"
                      value={tag}
                      onChange={setTag}
                      pinned={[{ value: '', label: 'All tags' }]}
                      options={tags.map((t) => ({ value: t, label: t }))}
                    />
                  </label>
                )}
                <label className="check-label job-filter-check">
                  <input
                    type="checkbox"
                    checked={showArchived}
                    onChange={(e) => setShowArchived(e.target.checked)}
                  />
                  Show archived
                </label>
                <div className="job-filter-field job-filter-sort">
                  <label>
                    <span>Sort by:</span>
                    <select
                      aria-label="Sort templates"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                    >
                      <option value="name">Name</option>
                      <option value="category">Category</option>
                      <option value="recent">Most changed</option>
                    </select>
                  </label>
                </div>
              </div>
            )}
          </div>
          {!visible.length ? (
            <div className="empty">
              <h2>No templates yet</h2>
              <p>
                A template works out a price from costs: enter the variables staff fill in, the quantities to
                calculate, the expenses, and your markup or margin.
              </p>
            </div>
          ) : !shown.length ? (
            <p className="muted">No templates match the search or category.</p>
          ) : (
            <div className="template-grid">
              {shown.map((t) => {
                const problem = t.archived ? '' : templateProblem(ledger, t);
                return (
                  <article className="template-card" key={t.id}>
                    <div className="row-between">
                      <span className="badge">{t.category || 'General'}</span>
                      <small>v{t.version}</small>
                    </div>
                    <h3>{t.name}</h3>
                    <p className="muted">{t.description || 'A reusable pricing template.'}</p>
                    {(t.tags ?? []).length > 0 && (
                      <ul className="tag-chips" aria-label="Tags">
                        {t.tags!.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    )}
                    <small>
                      {t.variables.length} editable variables · {t.computed.length} computed variables ·{' '}
                      {t.expenses.length} expenses · {t.pricing.rate}% {t.pricing.method}
                    </small>
                    {t.archived && <span className="badge unpaid">Archived</span>}
                    {problem && (
                      <p className="danger-text" role="status">
                        Cannot price with today's costs: {problem}
                      </p>
                    )}
                    <div className="material-actions">
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => setExporting({ templates: [t], share: false })}
                      >
                        <Icon name="export" /> Export
                      </button>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => setExporting({ templates: [t], share: true })}
                      >
                        <Icon name="share" /> Share
                      </button>
                      {!t.archived && (
                        <button
                          type="button"
                          className="text-button"
                          disabled={!canSave}
                          onClick={() => setEditing(structuredClone(t))}
                        >
                          <Icon name="edit" /> Edit
                        </button>
                      )}
                      <button
                        type="button"
                        className="text-button"
                        disabled={!canSave}
                        onClick={() =>
                          setEditing({
                            ...structuredClone(t),
                            id: crypto.randomUUID(),
                            name: `${t.name} copy`,
                            version: 1,
                            archived: false,
                          })
                        }
                      >
                        <Icon name="copy" /> Duplicate
                      </button>
                      <button
                        type="button"
                        className={`text-button ${t.archived ? '' : 'danger-text'}`}
                        disabled={!canSave}
                        onClick={() =>
                          void saveTemplates(
                            pricing.templates.map((x) =>
                              x.id === t.id ? { ...x, archived: !x.archived, version: x.version + 1 } : x,
                            ),
                            `${t.name} ${t.archived ? 'restored' : 'archived'}.`,
                          ).catch(() => {})
                        }
                      >
                        <Icon name={t.archived ? 'restore' : 'archive'} />{' '}
                        {t.archived ? 'Restore' : 'Archive'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
      {tab === 'costs' && canSeeCosts && (
        <>
          <section className="stats catalogue-stats">
            <article>
              <span>Costs for formulas</span>
              <strong>{costs.length}</strong>
              <small>{w('Services')} with a template cost</small>
            </article>
            <article>
              <span>Private costs</span>
              <strong>{costs.filter((s) => s.private).length}</strong>
              <small>Used in templates only, never sold</small>
            </article>
          </section>
          {canEditCosts && (
            <div className="toolbar">
              <ToolbarActions>
                <button
                  type="button"
                  className="secondary"
                  disabled={!ready || busy}
                  onClick={() => costsInput.current?.click()}
                >
                  <Icon name="import" /> Import costs
                </button>
                <button
                  type="button"
                  disabled={!ready || busy}
                  onClick={() => {
                    setEditingCost(null);
                    setAdding(true);
                    setCostKey('');
                    setCostName('');
                  }}
                >
                  <Icon name="add" /> Add private cost
                </button>
              </ToolbarActions>
            </div>
          )}
          <h3>Costs used in formulas</h3>
          <p className="muted">
            Any {w('service')} or product with a template cost can be used in formulas by its formula name.
            Private ones are for templates only and never appear at checkout. Change costs on the{' '}
            {w('Services')} page; saved orders and quotations keep the costs they were priced with.
          </p>
          {costs.length > 8 && (
            <input
              type="search"
              aria-label="Search costs"
              placeholder="Search costs or formula names"
              value={costQuery}
              onChange={(e) => setCostQuery(e.target.value)}
            />
          )}
          {!costs.length ? (
            <p className="empty">
              No costs yet. Add a template cost to a {w('service')}, or use Add private cost.
            </p>
          ) : (
            <div className="table-wrap">
              <ResponsiveTable
                columns={[
                  { index: 0, label: w('Item'), details: [1] },
                  { index: 2, label: 'Cost', details: [3] },
                ]}
              >
                <table aria-label="Costs used in formulas">
                  <thead>
                    <tr>
                      <th>{w('Item')}</th>
                      <th>Formula name</th>
                      <th className="numeric">Cost</th>
                      <th className="numeric">Per unit</th>
                      {canEditCosts && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {shownCosts.map((s) => {
                      const unit = consumptionUnit(s, ledger.materials);
                      const cost = itemTemplateCost(ledger, s);
                      return (
                        <tr key={s.id}>
                          <td>
                            {s.description}
                            <small>
                              {s.private ? 'Private · templates only' : 'Also sold'}
                              {s.materialId
                                ? ` · ${w('stock item')}: ${ledger.materials.find((m) => m.id === s.materialId)?.name}`
                                : ''}
                            </small>
                          </td>
                          <td>
                            <code>{s.costing!.key}</code>
                            {!s.private && (
                              <small>
                                <code>{s.costing!.key}_price</code> = {currency(s.price)} selling price
                              </small>
                            )}
                          </td>
                          <td className="numeric">
                            {hasCost(s.costing) ? (
                              <>
                                {currency(s.costing!.amount!)} for {s.costing!.per} {unit}
                                {ownBasis(s.costing) ? <small>+ its material's cost</small> : null}
                                {s.costing!.unit ? <small>bought as {s.costing!.unit}</small> : null}
                              </>
                            ) : (
                              <small>
                                {s.materialId ? "Its material's cost" : 'No cost · selling price only'}
                              </small>
                            )}
                          </td>
                          <td className="numeric">
                            {cost.rate === null ? '—' : maskAmounts(`₦${cost.rate} / ${unit}`)}
                            {cost.unknown && (
                              <small>{cost.rate === null ? 'Not known' : 'Part not known'}</small>
                            )}
                          </td>
                          {canEditCosts && (
                            <td className="cell-fit">
                              {s.private ? (
                                <button
                                  type="button"
                                  className="text-button"
                                  disabled={!ready || busy || !!editBlock(s)}
                                  title={editBlock(s) || undefined}
                                  onClick={() => {
                                    setEditingCost(s);
                                    setCostKey(s.costing?.key ?? '');
                                    setCostName(s.description);
                                    setAdding(true);
                                  }}
                                >
                                  <Icon name="edit" /> Edit
                                </button>
                              ) : (
                                <small>{w('Services')} page</small>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ResponsiveTable>
            </div>
          )}
        </>
      )}
      {costImport && canEditCosts && (
        <CostImportDialog
          costs={costImport}
          ledger={ledger}
          actor={actor}
          canSave={ready && !busy}
          onSave={onSaveCosts}
          onClose={() => setCostImport(null)}
          onDone={(text) => setMessage(text)}
        />
      )}
      {exporting && canManage && (
        <TemplateExportDialog
          templates={exporting.templates}
          ledger={ledger}
          share={exporting.share}
          onClose={() => setExporting(null)}
        />
      )}
      {importing && canManage && (
        <TemplateImportDialog
          file={importing}
          ledger={ledger}
          pricing={pricing}
          busy={busy}
          canSave={canSave}
          onClose={() => setImporting(null)}
          onSave={(templates) =>
            saveTemplates(templates, `${importing.templates.length} template(s) imported.`)
          }
        />
      )}
      {editing && (
        <TemplateEditor
          key={editing.id}
          initial={editing}
          ledger={ledger}
          known={known}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={saveOne}
        />
      )}
      {adding && (
        <Modal
          title={editingCost ? 'Edit private cost' : 'Add private cost'}
          busy={busy}
          onClose={closeCostEditor}
          footer={
            <DialogActions form={costFormId} busy={busy} onCancel={closeCostEditor}>
              {editingCost ? 'Save changes' : 'Save private cost'}
            </DialogActions>
          }
        >
          <p className="muted">
            A cost used only in templates (for example labour, plates, electricity or a material you never
            sell on its own). It is saved as a private {w('service')} and never offered at checkout.
          </p>
          <form id={costFormId} onSubmit={addCost}>
            <fieldset disabled={busy}>
              <div className="form-grid">
                <label>
                  Name
                  <input
                    name="description"
                    maxLength={500}
                    required
                    placeholder="e.g. Printing plate"
                    defaultValue={editingCost?.description ?? ''}
                    onChange={(e) => {
                      setCostName(e.target.value);
                      // The suggestion follows the name until a formula name is typed.
                      if (!editingCost && (!costKey || costKey === suggestCostKey(costName, ledger.services)))
                        setCostKey(
                          e.target.value.trim() ? suggestCostKey(e.target.value, ledger.services) : '',
                        );
                    }}
                  />
                </label>
                <FormulaNameField
                  itemName={costName}
                  value={costKey}
                  onChange={setCostKey}
                  services={ledger.services}
                  templates={templates}
                  ownId={editingCost?.id}
                  was={editingCost?.costing?.key}
                  privateItem
                />
                <label>
                  {ownBasis(editingCost?.costing) ? 'Additional cost (₦)' : 'Cost (₦)'}
                  <CurrencyInput
                    name="amount"
                    defaultValue={
                      editingCost?.costing?.amount != null
                        ? (editingCost.costing.amount / 100).toFixed(2)
                        : undefined
                    }
                  />
                </label>
                <label>
                  For how many units
                  <input
                    name="per"
                    type="number"
                    min="0.001"
                    step="0.001"
                    defaultValue={editingCost?.costing?.per ?? 1}
                    required
                  />
                  <small>e.g. ₦5,000 for 500 sheets: enter 500.</small>
                </label>
                <label>
                  Bought as (optional)
                  <input
                    name="unit"
                    maxLength={40}
                    placeholder="e.g. ream"
                    defaultValue={editingCost?.costing?.unit ?? ''}
                  />
                </label>
                <label>
                  {w('Stock item')} (optional)
                  <SearchSelect
                    label={w('Stock item')}
                    name="material"
                    defaultValue={editingCost?.materialId ?? ''}
                    pinned={[{ value: '', label: 'No stock — cost only' }]}
                    options={ledger.materials
                      .filter((m) => !m.archived)
                      .map((m) => ({ value: m.id, label: `${m.name} (${m.measurementUnit})` }))}
                  />
                  <small>Link a material when templates should take it out of stock.</small>
                </label>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}
    </section>
  );
}
