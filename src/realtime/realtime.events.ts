/** Client → server */
export const ClientEvents = {
  JOIN_PROJECT: 'project:join',
  LEAVE_PROJECT: 'project:leave',
} as const;

/** Server → client */
export const ServerEvents = {
  TASK_CREATED: 'task.created',
  TASK_UPDATED: 'task.updated',
  TASK_DELETED: 'task.deleted',
  COMMENT_CREATED: 'comment.created',
  COMMENT_UPDATED: 'comment.updated',
  COMMENT_DELETED: 'comment.deleted',
  ERROR: 'error',
} as const;

export function projectRoom(projectId: string): string {
  return `project:${projectId}`;
}
