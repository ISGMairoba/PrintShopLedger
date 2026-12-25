// Activity log labels. Every action the server logs needs one: tests/console-labels.test.mjs checks.
/**
 * What each console action is called in the Activity log (console audit C-24).
 * @type {Record<string, string>}
 */
export const actionLabels = {
  'business.viewed': 'Opened business',
  'business.backup': 'Downloaded a backup',
  'trial.saved': 'Changed the free trial',
  'receipt_issuer.saved': 'Changed the receipt details',
  'usage_weights.saved': 'Changed the token values',
  'problem.resolve': 'Marked a problem fixed',
  'problem.reopen': 'Opened a problem again',
  'team.member_set': 'Changed team member',
  'team.member_added': 'Added team member',
  'team.password_reset': 'Reset team member password',
  'settings.saved': 'Saved business settings',
  'staff.created': 'Added staff',
  'staff.edit': 'Changed staff',
  'staff.grant': 'Gave staff access',
  'staff.revoke': 'Removed staff access',
  'staff.archive': 'Archived staff',
  'staff.restore': 'Restored staff',
  'staff.password_reset': 'Set staff password',
  'subscription.payment_voided': 'Voided a payment',
  'business.reset': 'Reset the business data',
  'business.restored': 'Restored the business from a backup',
  'business.removal_asked': 'Asked to remove the business',
  'business.removal_cancelled': 'Cancelled the removal',
  'business.removed': 'Removed the business',
  'device.sign-out': 'Asked a device to sign out',
  'device.cancel-sign-out': 'Cancelled a device sign-out',
  'device.forget': 'Removed a device from the list',
  'device.fresh-copy': 'Asked a device for a fresh copy',
  'device.cancel-fresh-copy': 'Cancelled a fresh copy',
  'plan.saved': 'Saved a plan',
  'subscription.saved': 'Changed the subscription',
  'subscription.payment': 'Recorded a payment',
};
