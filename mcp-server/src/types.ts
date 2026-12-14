import type { SupabaseClient } from '@supabase/supabase-js';

export type EventCategory = 'study' | 'work' | 'personal' | 'meeting' | 'other';
export type TaskStatus = 'todo' | 'in_progress' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';
export type NoteType = 'markdown' | 'code' | 'canvas' | 'text';
export type CodeLanguage = 'cpp' | 'python' | 'c' | 'typescript' | 'javascript';
export type HabitFrequency = 'daily' | 'weekdays' | 'custom_days';

export interface McpCalendarEvent {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly description?: string;
  readonly location?: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly allDay: boolean;
  readonly timezone?: string;
  readonly category: EventCategory;
  readonly color?: string;
  readonly linkedNoteIds: readonly string[];
  readonly linkedTaskIds: readonly string[];
  readonly rrule?: string;
  readonly exdates?: readonly string[];
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly deletedAt?: string | null;
}

export interface McpTask {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly description?: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  readonly startDate?: string;
  readonly dueDate?: string;
  readonly dueTime?: string;
  readonly durationMinutes?: number;
  readonly tags: readonly string[];
  readonly category?: string;
  readonly group?: string;
  readonly isBacklog: boolean;
  readonly isStarred: boolean;
  readonly linkedNoteIds: readonly string[];
  readonly skillId?: string | null;
  readonly topicId?: string | null;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt?: string | null;
  readonly deletedAt?: string | null;
}

export interface McpNote {
  readonly id: string;
  readonly userId: string;
  readonly folderId: string | null;
  readonly title: string;
  readonly content: string;
  readonly type: NoteType;
  readonly language?: CodeLanguage | null;
  readonly isFavorite: boolean;
  readonly isDaily: boolean;
  readonly dailyDate?: string | null;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly deletedAt?: string | null;
}

export interface McpHabit {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly description?: string;
  readonly category: string;
  readonly frequency: HabitFrequency;
  readonly targetDays: readonly number[];
  readonly accentColor: string;
  readonly sortOrder: number;
  readonly isArchived: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface McpHabitLog {
  readonly id: string;
  readonly habitId: string;
  readonly userId: string;
  readonly completedDate: string;
  readonly createdAt: string;
}

export interface AuthenticatedMcpContext {
  readonly userId: string;
  readonly userEmail?: string;
  readonly supabase: SupabaseClient;
  readonly defaultTimezone: string;
}

export interface McpServerConfig {
  readonly supabaseUrl: string;
  readonly supabaseAnonKey: string;
  readonly publicUrl: string;
  readonly allowedOrigins: readonly string[];
  readonly port: number;
  readonly writeRateLimitPerMinute: number;
  readonly defaultTimezone: string;
}
