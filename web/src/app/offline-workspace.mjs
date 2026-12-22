export const workspaceKey = (identity) => 'printshopledger-business-workspaces:' + identity;
export function cachedAccess(business, staff) {
  if (!business?.user?.id || !staff?.user?.id) return '';
  const key = business.user.id + ':' + staff.user.id;
  try {
    const items = JSON.parse(localStorage.getItem(workspaceKey(key)) ?? '[]');
    return Array.isArray(items) &&
      items.every(
        (item) => typeof item?.id === 'string' && item.id && (!item.userId || item.userId === staff.user.id),
      ) &&
      items.some(
        (item) => item.userId === staff.user.id && Number.isInteger(item.accessLevel) && item.accessLevel > 0,
      )
      ? key
      : '';
  } catch {
    return '';
  }
}
