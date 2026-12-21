import test from 'node:test';
import assert from 'node:assert/strict';
import { branchMember, validateBranches } from '../src/branches.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const base = { userId: id, role: 'manager', rank: 3, accessLevel: 3 };
test('switching branch uses personal authority without mutating the saved identity', () => {
  const branches = validateBranches([
    { id: 'main', name: 'Main' },
    { id: 'b-studio', name: 'Studio', staffRoles: { [id]: 1 } },
    { id: 'b-outlet', name: 'Outlet', staffRoles: { [id]: 2 }, inheritFrom: 'b-studio' },
  ]);
  assert.deepEqual(branchMember(base, branches[1]), { ...base, role: 'cashier', rank: 1, accessLevel: 1 });
  assert.deepEqual(branchMember(base, branches[2]), { ...base, role: 'admin', rank: 2, accessLevel: 2 });
  assert.equal(branchMember(base, branches[0]), base);
  assert.equal(base.rank, 3);
});
test('a branch cannot elevate, restore, or demote ownership', () => {
  for (const user of [
    { ...base, rank: 1, accessLevel: 1 },
    { ...base, accessLevel: 0 },
    { ...base, rank: 4 },
    { ...base, rank: 5 },
  ]) {
    assert.equal(branchMember(user, { staffRoles: { [id]: 2 } }), user);
  }
  assert.throws(
    () => validateBranches([{ id: 'main', name: 'Main', staffRoles: { [id]: 5 } }]),
    /staff role/,
  );
});
