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

  // Tasks
  TASK_CREATED: 'task.created',
  TASK_UPDATED: 'task.updated',
  TASK_DELETED: 'task.deleted',
  TASK_STATUS_CHANGED: 'task.status_changed',
  TASK_ASSIGNED: 'task.assigned',

  // Auth / account
  PASSWORD_CHANGED: 'auth.password.changed',
  PASSWORD_RESET: 'auth.password.reset',
  EMAIL_CHANGED: 'auth.email.changed',
  ACCOUNT_DELETED: 'auth.account.deleted',
  LOGIN_SUCCESS: 'auth.login.success',
  LOGIN_FAILED: 'auth.login.failed',
} as const;

export type AuditAction = (typeof AuditActions)[keyof typeof AuditActions];

/** Actions that are useful in a project activity feed (excludes pure auth noise). */
export const PROJECT_FEED_ACTIONS: readonly string[] = [
  AuditActions.MEMBER_ADDED,
  AuditActions.MEMBER_ROLE_CHANGED,
  AuditActions.MEMBER_REMOVED,
  AuditActions.OWNERSHIP_TRANSFERRED,
  AuditActions.PROJECT_CREATED,
  AuditActions.PROJECT_UPDATED,
  AuditActions.PROJECT_DELETED,
  AuditActions.TASK_CREATED,
  AuditActions.TASK_UPDATED,
  AuditActions.TASK_DELETED,
  AuditActions.TASK_STATUS_CHANGED,
  AuditActions.TASK_ASSIGNED,
];
