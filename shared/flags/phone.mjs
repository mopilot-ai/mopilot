// Phone feature flags: append new definitions here (docs/shared-files.md "Feature flags").

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['phone'];

export const DEFS = [
  {
    key: 'phone.lockScreenTriage',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      "Lock Screen triage of this Mac's chats (#6151): a needs-you push carries a sealed card, the phone may Allow or Deny it from the notification, and Settings > Connections offers the two switches per phone; off, pushes and notifications are as before",
  },
  {
    key: 'phone.runningTasks',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description: "A paired phone shows a chat's running sub-agents and background commands above its composer, and can stop them",
  },
];
