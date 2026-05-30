import type { Task, ProgressUpdate } from '@video-workflow/ui';
import type {
  CreateTaskInput,
  ListTasksInput,
  CursorPaginationInput,
  TaskConnection,
} from './types';

export class GraphQLClient {
  private endpoint: string;
  private userId: string;

  constructor(config: { endpoint: string; userId: string }) {
    this.endpoint = config.endpoint;
    this.userId = config.userId;
  }

  private async request<T>(query: string, variables?: Record<string, any>): Promise<T> {
    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        variables,
      }),
    });

    const result = await response.json();

    if (result.errors) {
      throw new Error(result.errors[0].message);
    }

    return result.data as T;
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const query = `
      mutation CreateTask($input: CreateTaskInput!) {
        createTask(input: $input) {
          id
          userId
          originalFilename
          originalSize
          outputFormat
          status
          progress
          createdAt
          updatedAt
        }
      }
    `;

    const result = await this.request<{ createTask: any }>(query, { input: { ...input, userId: this.userId } });
    return this.mapTask(result.createTask);
  }

  async getTask(id: string): Promise<Task | null> {
    const query = `
      query GetTask($id: UUID!) {
        task(id: $id) {
          id
          userId
          originalFilename
          originalSize
          outputFormat
          status
          progress
          sourceUrl
          outputUrl
          errorMessage
          createdAt
          updatedAt
          completedAt
        }
      }
    `;

    const result = await this.request<{ task: any | null }>(query, { id });
    return result.task ? this.mapTask(result.task) : null;
  }

  async listTasks(input?: ListTasksInput): Promise<Task[]> {
    const query = `
      query ListTasks($userId: String, $status: TaskStatus, $limit: Int, $offset: Int) {
        tasks(userId: $userId, status: $status, limit: $limit, offset: $offset) {
          tasks {
            id
            userId
            originalFilename
            originalSize
            outputFormat
            status
            progress
            sourceUrl
            outputUrl
            errorMessage
            createdAt
            updatedAt
            completedAt
          }
          total
        }
      }
    `;

    const result = await this.request<{ tasks: { tasks: any[]; total: number } }>(query, {
      userId: input?.user_id || this.userId,
      status: input?.status,
      limit: input?.limit || 20,
      offset: input?.offset || 0,
    });

    return result.tasks.tasks.map(this.mapTask);
  }

  async listTasksPaginated(input?: CursorPaginationInput): Promise<TaskConnection> {
    const query = `
      query ListTasksPaginated(
        $first: Int,
        $after: String,
        $last: Int,
        $before: String,
        $userId: String,
        $status: TaskStatus,
        $createdAfter: DateTime,
        $createdBefore: DateTime
      ) {
        tasksConnection(
          first: $first,
          after: $after,
          last: $last,
          before: $before,
          userId: $userId,
          status: $status,
          createdAfter: $createdAfter,
          createdBefore: $createdBefore
        ) {
          edges {
            cursor
            node {
              id
              userId
              originalFilename
              originalSize
              outputFormat
              status
              progress
              sourceUrl
              outputUrl
              errorMessage
              createdAt
              updatedAt
              completedAt
            }
          }
          pageInfo {
            hasNextPage
            hasPreviousPage
            startCursor
            endCursor
          }
          totalCount
        }
      }
    `;

    const result = await this.request<{ tasksConnection: any }>(query, {
      first: input?.first,
      after: input?.after,
      last: input?.last,
      before: input?.before,
      userId: input?.user_id || this.userId,
      status: input?.status,
      createdAfter: input?.createdAfter,
      createdBefore: input?.createdBefore,
    });

    return {
      edges: result.tasksConnection.edges.map((edge: any) => ({
        cursor: edge.cursor,
        node: this.mapTask(edge.node),
      })),
      pageInfo: {
        hasNextPage: result.tasksConnection.pageInfo.hasNextPage,
        hasPreviousPage: result.tasksConnection.pageInfo.hasPreviousPage,
        startCursor: result.tasksConnection.pageInfo.startCursor,
        endCursor: result.tasksConnection.pageInfo.endCursor,
      },
      totalCount: result.tasksConnection.totalCount,
    };
  }

  async cancelTask(taskId: string): Promise<Task> {
    const query = `
      mutation CancelTask($taskId: UUID!) {
        cancelTask(taskId: $taskId) {
          id
          status
          updatedAt
        }
      }
    `;

    const result = await this.request<{ cancelTask: any }>(query, { taskId });
    return this.mapTask(result.cancelTask);
  }

  async getTaskHistory(taskId: string): Promise<any[]> {
    const query = `
      query GetTaskHistory($taskId: UUID!) {
        taskHistory(taskId: $taskId) {
          id
          event
          status
          progress
          message
          createdAt
        }
      }
    `;

    const result = await this.request<{ taskHistory: any[] }>(query, { taskId });
    return result.taskHistory;
  }

  private mapTask(gqlTask: any): Task {
    return {
      id: gqlTask.id,
      userId: gqlTask.userId,
      originalFilename: gqlTask.originalFilename,
      originalSize: gqlTask.originalSize,
      outputFormat: gqlTask.outputFormat,
      status: gqlTask.status,
      progress: gqlTask.progress,
      sourceUrl: gqlTask.sourceUrl,
      outputUrl: gqlTask.outputUrl,
      errorMessage: gqlTask.errorMessage,
      callbackUrl: gqlTask.callbackUrl,
      createdAt: gqlTask.createdAt,
      updatedAt: gqlTask.updatedAt,
      completedAt: gqlTask.completedAt,
    } as Task;
  }
}

export const createGraphQLClient = (endpoint: string, userId: string): GraphQLClient => {
  return new GraphQLClient({ endpoint, userId });
};
