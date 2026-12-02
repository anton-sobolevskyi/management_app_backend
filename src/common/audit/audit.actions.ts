/**
 * Canonical action names for AuditEvent.action.
 * Keep them stable – they are part of the public audit contract.
 */
export const AuditActions = {
  // Project membership
  MEMBER_ADDED: 'project.member.added',
  MEMBER_ROLE_CHANGED: 'project.member.role_changed',
  MEMBER_REMOVED: 'project.member.removed',
  OWNERSHIP_TRANSFERRED: 'project.ownership.transferred',

  // Project lifecycle
  PROJECT_CREATED: 'project.created',
  PROJECT_UPDATED: 'project.updated',
  PROJECT_DELETED: 'project.deleted',

  // Auth / account
  PASSWORD_CHANGED: 'auth.password.changed',
  PASSWORD_RESET: 'auth.password.reset',
  EMAIL_CHANGED: 'auth.email.changed',
  ACCOUNT_DELETED: 'auth.account.deleted',
  LOGIN_SUCCESS: 'auth.login.success',
  LOGIN_FAILED: 'auth.login.failed',
} as const;

export type AuditAction = (typeof AuditActions)[keyof typeof AuditActions];
