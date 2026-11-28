import { useMemo, useState } from 'react';
import DocumentActions from './DocumentActions';
import Icon from './Icon';
import Modal from './Modal';
import { useBusinessOptions } from './BusinessOptionsContext';
import { useWords } from './Words';
import {
  SHEET_DUE,
  SHEET_SORTS,
  defaultJobSheets,
  pendingJob,
  sheetJobs,
  sheetModel,
  sheetSections,
} from './job-sheet.mjs';
import { teamPeople } from './team.mjs';
import type { SheetModel } from './job-sheet-pdf';
import type { DocSize, ReceiptMedia } from './receipt-pdf';
import type { Job, Ledger, TeamPerson } from './types';
import type { Branding } from './useBusinessBranding';

/** Print Settings' paper, as the sheet's size: the roll, or A5/A4 by width. */
const sheetSize = (size: DocSize | ReceiptMedia): DocSize =>
  typeof size === 'string' ? size : size.layout === 'roll' ? 'roll' : size.width <= 150 ? 'a5' : 'a4';

/**
 * Print job list (plans/job-sheets.md): the picked jobs or every pending one, filtered and sorted,
 * for everyone or per person, with a table per job to write the stage times and who did them.
 */
export default function JobSheetDialog({
  ledger,
  picked,
  scope,
  business,
  printedBy,
  settings,
  onClose,
}: {
  ledger: Ledger;
  /** Jobs ticked on the Jobs page (none: every pending job). */
  picked: Job[];
  scope: string;
  business: Branding;
  printedBy: string;
  settings?: Partial<ReturnType<typeof defaultJobSheets>>;
  onClose: () => void;
}) {
  const { w, stage: stageName } = useWords();
  const { stageHours, jobStages } = useBusinessOptions();
  const s = { ...defaultJobSheets(), ...settings };
  const pending = useMemo(() => ledger.jobs.filter(pendingJob), [ledger.jobs]);
  const [which, setWhich] = useState<'picked' | 'pending'>(picked.length ? 'picked' : 'pending');
  const [stage, setStage] = useState('');
  const [due, setDue] = useState('any');
  const [sort, setSort] = useState<string>(s.sort);
  const people = (teamPeople(ledger) as TeamPerson[]).filter((p) => !p.archived);
  const [mode, setMode] = useState('all');
  const [unassigned, setUnassigned] = useState(true);
  const [prices, setPrices] = useState(s.prices);
  const [phone, setPhone] = useState(s.phone);
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const jobs = useMemo(
    () => sheetJobs(ledger, which === 'picked' ? picked : pending, { stage, due, sort }),
    [ledger, which, picked, pending, stage, due, sort],
  );
  const sections = useMemo(
    () => sheetSections(ledger, jobs, { mode, unassigned, stageHours, stage: stageName }),
    [ledger, jobs, mode, unassigned, stageHours, stageName],
  );
  const shown = new Set(sections.flatMap((x) => x.jobs.map((j) => j.job.id))).size;
  const model = (): SheetModel =>
    sheetModel(ledger, sections, {
      business: business.businessName,
      printedBy,
      prices,
      phone,
      sort,
      stage: stageName,
    }) as SheetModel;
  const stages = [...new Set([...jobStages, ...pending.map((j) => j.productionStatus ?? 'Added')])].filter(
    (x) => !['Completed', 'Collected', 'Cancelled'].includes(x),
  );
  return (
    <Modal
      title={w('Print the job list')}
      onClose={onClose}
      footer={
        <div className="dialog-action-buttons">
          <button type="button" className="secondary" onClick={onClose}>
            <Icon name="close" /> Close
          </button>
        </div>
      }
    >
      {notice && (
        <p className={notice.tone === 'error' ? 'notice' : 'success'} role="status">
          {notice.text}
        </p>
      )}
      <div className="form-grid">
        <label>
          {w('Jobs')}
          <select
            aria-label="Which jobs"
            value={which}
            onChange={(e) => setWhich(e.target.value as typeof which)}
          >
            {picked.length > 0 && <option value="picked">{w(`The ${picked.length} selected`)}</option>}
            <option value="pending">{w(`All pending (${pending.length})`)}</option>
          </select>
        </label>
        <label>
          Stage
          <select aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">Any stage</option>
            {stages.map((x) => (
              <option key={x} value={x}>
                {stageName(x)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Due
          <select aria-label="Due" value={due} onChange={(e) => setDue(e.target.value)}>
            {SHEET_DUE.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort by
          <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}>
            {SHEET_SORTS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {people.length > 0 && (
          <label>
            For
            <select aria-label="For" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="all">Everyone, one list</option>
              <option value="each">Each person on their own page</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  Only {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {mode === 'each' && (
        <label className="check-row">
          <input type="checkbox" checked={unassigned} onChange={(e) => setUnassigned(e.target.checked)} />
          Add a page for work no one is assigned to
        </label>
      )}
      <label className="check-row">
        <input type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} />
        Show prices and balances
      </label>
      <label className="check-row">
        <input type="checkbox" checked={phone} onChange={(e) => setPhone(e.target.checked)} />
        Show customer phone numbers
      </label>
      <p className="muted" aria-live="polite">
        {shown
          ? `${shown} ${shown === 1 ? w('job') : w('jobs')}${mode === 'each' ? ` for ${sections.length} ${sections.length === 1 ? 'list' : 'lists'}` : ''}. Each stage has room to write when it started and finished, how many and who did it; done stages are filled in.`
          : w('No jobs match. Change the choices above.')}
      </p>
      <DocumentActions
        scope={scope}
        business={business}
        title={w('Job list')}
        fileName="Job-list"
        disabled={!shown}
        pdf={(pdfs, size) => pdfs.createJobSheetPdf(model(), sheetSize(size))}
        picture={(pdfs, size) => pdfs.createJobSheetImage(model(), size)}
        message={{ text: w('Job list') }}
        onNotice={(text, tone = 'success') => setNotice({ text, tone })}
      />
    </Modal>
  );
}
