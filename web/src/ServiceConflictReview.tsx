import { currency } from './screen-money';
import Icon from './Icon';
import { useState } from 'react';
import Modal from './Modal';
import { serviceCode } from './services.mjs';
import { materialCode } from './material-display.mjs';
import type { ServiceSyncConflict } from './cloud';
import { renameActive as wt } from './Words';
type Props = {
  conflict: ServiceSyncConflict;
  busy: boolean;
  message?: string;
  onClose: () => void;
  onResolve: (choice: 'local' | 'cloud', materialId: string | null) => Promise<void>;
};
export default function ServiceConflictReview({ conflict, busy, onResolve, onClose, message }: Props) {
  const { local, remote, materials } = conflict;
  const options = materials.filter((item) => !item.archived || item.id === remote?.materialId);
  const [materialId, setMaterialId] = useState(
    options.some((item) => item.id === local.materialId) ? (local.materialId ?? '') : '',
  );
  const materialName = (id: string | null) =>
    id === null
      ? wt('No material')
      : (materials.find((item) => item.id === id)?.name ?? wt('Material unavailable'));
  return (
    <Modal title={wt('Review service changes')} wide busy={busy} onClose={onClose}>
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      <p>{serviceCode(local.id)}</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>This device</th>
              <th>Business workspace</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Description</td>
              <td>{local.description}</td>
              <td>{remote?.description ?? 'Not yet created'}</td>
            </tr>
            <tr>
              <td>{wt('Base material')}</td>
              <td>{materialName(local.materialId)}</td>
              <td>{remote ? materialName(remote.materialId) : '-'}</td>
            </tr>
            <tr>
              <td>Price</td>
              <td>{currency(local.price)}</td>
              <td>{remote ? currency(remote.price) : '-'}</td>
            </tr>
            <tr>
              <td>Status</td>
              <td>{local.archived ? 'Archived' : 'Active'}</td>
              <td>{remote ? (remote.archived ? 'Archived' : 'Active') : '-'}</td>
            </tr>
            <tr>
              <td>Modified by</td>
              <td>{local.modifiedByLabel}</td>
              <td>{remote?.modifiedByLabel ?? '-'}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <label>
        {wt("Base material for this device's version")}
        <select disabled={busy} value={materialId} onChange={(e) => setMaterialId(e.target.value)}>
          <option value="">{wt('No material — service only')}</option>
          {options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} ({materialCode(item.id, materials)}){item.archived ? ' · Archived' : ''}
            </option>
          ))}
        </select>
      </label>
      <p>
        {wt(
          'Keeping the business version discards pending changes to this service on this device. Other pending records are kept.',
        )}
      </p>
      <div className="material-actions">
        <button disabled={busy} onClick={() => void onResolve('local', materialId || null)}>
          <Icon name="restore" /> Keep this device's version
        </button>
        <button
          className="secondary"
          disabled={busy}
          onClick={() => void onResolve('cloud', materialId || null)}
        >
          <Icon name="sync" /> Keep business version
        </button>
      </div>
    </Modal>
  );
}
